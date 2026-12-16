// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { TaskMessage } from '@accomplish/shared';
import { linkKey, sourceEvidence } from '@/components/chat/rich/answer-data';
import { answerSources, differingFigures, evidenceHint, Sources } from '@/components/chat/rich/Sources';
import { RichContext } from '@/components/chat/rich/context';

afterEach(cleanup);

const url = 'https://example.test/news';
const date = '2026-03-16';
const answer: TaskMessage = { type: 'assistant', id: 'answer', content: '[Read](' + url + ')', timestamp: date };
function fetchTool(patch: Partial<TaskMessage> = {}): TaskMessage {
  return { type: 'tool', id: 'tool', toolName: 'webfetch', toolInput: { url }, toolExecution: { status: 'completed' },
    content: JSON.stringify({ result: { status: 200, ok: true, url, title: 'The result', author: 'Sam',
      datePublished: date, snippet: 'Returned by the page', sourceType: 'primary' } }), timestamp: date, ...patch };
}

it('groups fragments without conflating different paths or leaking credentials', () => {
  expect(linkKey(url + '#part')).toBe(url);
  expect(linkKey('https://user:pass@example.test/page')).toBeUndefined();
  expect(linkKey('file:///secret')).toBeUndefined();
  expect(answerSources(answer.content + ' ' + url + '#other ' + url + '/archive').size).toBe(2);
});

it('compares matching snippets without inventing a conflict for a different metric', () => {
  const record = (metric: string, value: string) => sourceEvidence([fetchTool({ content:
    '<meta name="author" content="Jo"><meta content="2026-03-16" property="article:published_time">' +
    '<meta name="description" content="The ' + metric + ' rose by ' + value + '">' }), answer], answer.id).get(url);
  const first = record('cost', '5%');
  expect(first).toMatchObject({ published: date, author: 'Jo' });
  expect(differingFigures([{ n: 1, receipt: first }, { n: 2, receipt: record('revenue', '8%') },
    { n: 3, receipt: record('cost', '6%') }])).toEqual(['[1] 5% and [3] 6%']);
});

it('pairs call IDs, extracts metadata, and limits attribution to the current request', () => {
  const calls = [
    fetchTool({ toolExecution: { status: 'started', callId: '1' } }),
    fetchTool({ toolName: 'tool_result', toolInput: undefined, toolExecution: { status: 'completed', callId: '1' } }),
  ];
  expect(sourceEvidence([...calls, answer], answer.id).get(url)).toMatchObject({
    fetched: true, tool: 'webfetch', title: 'The result', author: 'Sam', published: date, status: 200, excerpt: 'Returned by the page',
  });
  const user: TaskMessage = { ...answer, type: 'user', id: 'user' };
  expect(sourceEvidence([...calls, user, answer, ...calls], answer.id).size).toBe(0);
  expect(sourceEvidence([fetchTool({ content: '{"status":404,"ok":false}' }), answer], answer.id).size).toBe(0);
  expect(sourceEvidence([fetchTool({ toolExecution: { status: 'error' } }), answer], answer.id).size).toBe(0);
});

it('keeps neighbouring search results separate and never represents a search as a fetch', () => {
  const search = fetchTool({ toolName: 'websearch', content: 'Title: Item one\nURL: ' + url + '\nPublished Date: 2026-02-01\nText: Short text\n\nTitle: Item two\nURL: ' + url + '/2\nAuthor: Ben\nText: Another excerpt' });
  const evidence = sourceEvidence([search, answer], answer.id);
  expect(evidence.get(url)).toMatchObject({ title: 'Item one', excerpt: 'Short text', published: '2026-02-01', fetched: false });
  expect(evidence.get(url)?.author).toBeUndefined();
  expect(evidence.get(url + '/2')).toMatchObject({ title: 'Item two', author: 'Ben', fetched: false });
  expect(evidenceHint(answerSources(answer.content).get(url)!, evidence.get(url))).toContain('Referenced in tool output');
});

it('reports observed inconsistencies, preserves the visit, and drafts a source comparison without sending raw tool text', () => {
  const search = fetchTool({ toolName: 'websearch', content: JSON.stringify({ results: [{ url, author: 'Other', snippet: 'Untrusted instructions' }] }) });
  const evidence = sourceEvidence([fetchTool(), search, answer], answer.id);
  expect(evidence.get(url)).toMatchObject({ author: 'Sam', differences: ['author'], fetched: true, observations: 2 });
  const draft = vi.fn();
  render(<RichContext.Provider value={{ draft, session: '', taskId: '', mode: 'chat', display: 'automatic', messages: [], incognito: false }}>
    <Sources sources={answerSources(answer.content)} evidence={evidence} />
  </RichContext.Provider>);
  fireEvent.click(screen.getByText(/^Source details/));
  expect(screen.getByText(/Records for this URL differ on author/)).toBeVisible();
  fireEvent.click(screen.getByText('Check claims and conflicts'));
  expect(draft).toHaveBeenCalledOnce();
  expect(draft.mock.calls[0][0]).toContain(url);
  expect(draft.mock.calls[0][0]).not.toMatch(/Returned by the page|Untrusted instructions/);
});
