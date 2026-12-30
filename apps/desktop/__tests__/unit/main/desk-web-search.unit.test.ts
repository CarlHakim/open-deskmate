import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebContext } from '@main/services/desk-web/context';
import type { StoredTask } from '@main/store/taskHistory';
import { search } from '@main/services/desk-web/search';

const history = vi.hoisted(() => ({ tasks: [] as StoredTask[], read: vi.fn() }));
vi.mock('@main/store/agents', () => ({ getAgent: (id: string) => (id === 'missing' ? undefined : { id }) }));
vi.mock('@main/store/buildTaskHistory', () => ({
  buildSessionsForWeb: () => new Map([['build', { title: 'Renamed project' }]]),
}));
vi.mock('@main/store/taskHistory', () => ({
  getTasks: (agentId: string) => {
    history.read(agentId);
    return history.tasks;
  },
}));

function web(grants = ['chat', 'build'], deviceId = 'laptop') {
  return {
    deviceId,
    grants,
    require(...keys: string[]) {
      if (keys.some((key) => !grants.includes(key))) throw new Error('Denied');
    },
    visible: (task: StoredTask) => task.id !== 'outside',
  } as WebContext;
}
function task(id: string, patch: Partial<StoredTask> = {}): StoredTask {
  return {
    id,
    status: 'completed',
    createdAt: '',
    agentId: 'john',
    prompt: 'Prompt',
    messages: [{ id: 'm', timestamp: '', type: 'assistant', content: 'Something to find' }],
    ...patch,
  };
}
const input = { agentId: 'john', query: 'find' };

describe('paired conversation search', () => {
  beforeEach(() => {
    history.tasks = [];
    history.read.mockReset();
  });

  it('rejects invalid input and missing permissions before accessing history', () => {
    expect(() => search(web([]), input)).toThrow('Denied');
    expect(() => search(web(), { ...input, agentId: 'missing' })).toThrow();
    expect(() => search(web(), { ...input, mode: 'other' })).toThrow('Invalid conversation mode');
    for (const query of [' ', 'a'.repeat(161), null, ['invalid']])
      expect(() => search(web(), { ...input, query })).toThrow();
    expect(history.read).not.toHaveBeenCalled();
  });

  it('filters by mode before reading messages or paging, keeping shared Inbox and older searches intact', () => {
    const builds = Array.from({ length: 21 }, (_, i) => task('build-' + i, { buildMode: true }));
    history.tasks = [...builds, task('legacy-chat'), task('regular-chat', { buildMode: false })];
    const page = search(web(), { ...input, mode: 'build' });
    expect(page.results).toHaveLength(20);
    expect(page.cursor).toBeTruthy();
    expect(() => search(web(), { ...input, mode: 'chat', cursor: page.cursor })).toThrow('expired');
    expect(() => search(web(), { ...input, cursor: page.cursor })).toThrow('expired');
    const next = search(web(), { ...input, mode: 'build', cursor: page.cursor });
    expect(next.results.map((hit) => hit.taskId)).toEqual(['build-20']);
    expect(search(web(['chat']), { ...input, mode: 'build' }).results).toEqual([]);
    const inbox = search(web(), input);
    const last = search(web(), { ...input, cursor: inbox.cursor });
    expect(last.results.map((hit) => hit.taskId)).toEqual(['build-20', 'legacy-chat', 'regular-chat']);
    for (const build of builds)
      Object.defineProperty(build, 'messages', {
        get() {
          throw new Error('Chat search read a Build transcript');
        },
      });
    const chat = search(web(), { ...input, mode: 'chat' });
    expect(chat.results.map((hit) => hit.taskId)).toEqual(['legacy-chat', 'regular-chat']);
    expect(chat.cursor).toBeUndefined();
  });

  it('excludes private tasks even for the owner, hidden tasks, child sessions, other agents and unauthorized projects before scanning', () => {
    history.tasks = [
      task('private', { privacyMode: 'incognito' }),
      task('hidden', { hiddenFromHistory: true }),
      task('child', { parentTaskId: 'task' }),
      task('foreign', { agentId: 'george' }),
      task('outside', { buildMode: true }),
      task('build', { buildMode: true }),
    ];
    for (const item of history.tasks)
      Object.defineProperty(item, 'messages', {
        get() {
          throw new Error('private data read');
        },
      });
    history.tasks.push(task('allowed'));
    expect(search(web(['chat']), input).results.map((row) => row.taskId)).toEqual(['allowed']);
    expect(history.read).toHaveBeenCalledExactlyOnceWith('john');
  });

  it('matches literal text in titles, prompts and human or assistant replies with only one snippet per task', () => {
    const message = { id: 'note', timestamp: '', content: 'file[1].*' };
    history.tasks = [
      task('title', { summary: message.content }),
      task('prompt', { prompt: message.content }),
      task('user', {
        messages: [
          { ...message, type: 'user' },
          { ...message, type: 'assistant' },
        ],
      }),
      task('reply', { messages: [{ ...message, type: 'assistant', content: 'x'.repeat(900) + message.content }] }),
      task('tool', {
        messages: [
          { ...message, type: 'tool' },
          { ...message, type: 'system' },
        ],
      }),
      task('meta', { messages: [{ ...message, type: 'assistant', content: 'file1.txt', toolInput: message }] }),
      task('build', { buildMode: true }),
    ];
    const page = search(web(), { ...input, query: 'FILE[1].*' });
    expect(page.results.map((row) => row.taskId)).toEqual(['title', 'prompt', 'user', 'reply']);
    expect(page.results[3]).toMatchObject({ messageId: 'note', snippet: '…' + 'x'.repeat(60) + message.content });
    expect(search(web(), { ...input, query: 'renamed' }).results).toEqual([
      expect.objectContaining({ title: 'Renamed project', buildMode: true, taskId: 'build' }),
    ]);
  });

  it('pages without dropping split matches and rejects stale or cross-device positions', () => {
    history.tasks = [task('long', { prompt: 'x'.repeat(1024 * 1024 - 2) + 'find', messages: [] })];
    expect(search(web(), input).results[0]?.snippet).toContain('find');
    history.tasks[0].prompt = 'x'.repeat(1024 * 1024 + 8) + 'find';
    const page = search(web(), input);
    expect(page.results).toEqual([]);
    expect(page.cursor).toBeTruthy();
    const next = { ...input, cursor: page.cursor };
    expect(() => search(web(['chat'], 'phone'), next)).toThrow();
    expect(() => search(web(), { ...next, query: 'different' })).toThrow();
    expect(() => search(web(), { ...next, agentId: 'george' })).toThrow();
    expect(search(web(), next)).toEqual({ results: [expect.objectContaining({ taskId: 'long' })] });
    history.tasks[0].privacyMode = 'incognito';
    expect(() => search(web(), next)).toThrow();
  });

  it('limits results and resumes at the same task after new history arrives', () => {
    history.tasks = Array.from({ length: 21 }, (_, i) => task(String(i)));
    const page = search(web(), input);
    expect(page.results).toHaveLength(20);
    history.tasks.unshift(task('new'));
    expect(search(web(), { ...input, cursor: page.cursor }).results.map((row) => row.taskId)).toEqual(['20']);
  });
});
