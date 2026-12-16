// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { richAnswerInstructions, type TaskMessage } from '@accomplish/shared';
import { AnswerScope } from '@/components/chat/InteractiveAnswer';
import { useAgentStore } from '@/stores/agentStore';
import { RichMarkdown } from '@/components/chat/rich/RichMarkdown';
import {
  RichContext,
  type RichContextValue,
  queueAnswer,
  takeAnswer,
  useRichPreference,
} from '@/components/chat/rich/context';
import { calculate } from '@/components/chat/rich/Calculator';
import { agentVersions } from '@/components/chat/rich/answer-data';
import { Compare } from '@/components/chat/rich/Compare';

afterEach(cleanup);
const answer = (id: string, content: string): TaskMessage => ({
  id,
  content,
  type: 'assistant',
  timestamp: new Date().toISOString(),
});
const source = (data: unknown) => '\`\`\`deskmate\n' + JSON.stringify(data) + '\n\`\`\`';
const show = (text: string, options: Partial<RichContextValue> = {}) =>
  render(
    <RichContext.Provider
      value={{
        mode: 'chat',
        display: 'automatic',
        session: 'session',
        taskId: 'task',
        messages: [answer('a', text)],
        incognito: false,
        ...options,
      }}
    >
      <AnswerScope.Provider value="a">
        <RichMarkdown>{text}</RichMarkdown>
      </AnswerScope.Provider>
    </RichContext.Provider>
  );
it.each(['chat', 'build'] as const)('supports rich answers and the original budget widget in %s', (mode) => {
  const budget = source({
    title: 'Budget',
    type: 'budget',
    quantity: 1,
    currency: 'EUR',
    items: [{ label: 'Example', unitPrice: 3 }],
  });
  show(
    budget +
      '\n\n' +
      source({ type: 'metrics', title: 'Performance', items: [{ label: 'Duration', value: '30 min' }] }),
    { mode }
  );
  expect(screen.getByLabelText('Budget quantity')).toBeVisible();
  expect(screen.getByText('30 min')).toBeVisible();
});

it('handles incomplete JSON and text only without executing markup', async () => {
  show('\`\`\`deskmate\n{"type":"script"\n\`\`\`\n\n<script>alert(42)</script>', { display: 'text' });
  expect(document.querySelector('script,iframe,dialog')).toBeNull();
  expect(screen.getByText(/script.*42/)).toBeVisible();
});
it('renders inline and display math and keeps code literal', async () => {
  show('Try $x^2$.\n\n$$\n\\frac{3}{2}\n$$\n\n\`$money$\`');
  await waitFor(() => expect(document.querySelectorAll('.katex')).toHaveLength(2));
  expect(screen.getByText('$money$')).toBeVisible();
});
it('keeps form answers local and excludes hidden conditional fields', () => {
  const draft = vi.fn();
  show(
    source({
      title: 'Site',
      type: 'form',
      fields: [
        { type: 'checkbox', label: 'Shop' },
        { label: 'Products', type: 'number', when: { field: 'Shop', equals: 'Yes' } },
      ],
    }),
    { draft }
  );
  fireEvent.click(screen.getByText('Yes'));
  fireEvent.change(screen.getByLabelText('Products'), { target: { value: '13' } });
  fireEvent.click(screen.getByText('Yes'));
  expect(draft).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Add answers to draft'));
  expect(draft).toHaveBeenCalledWith('My answers for Site\nShop: No');
});
it('evaluates a restricted calculator and plots against a selected variable locally', () => {
  expect(calculate('2^3^2', new Map())).toBe(512);
  expect(calculate('sqrt(9) + 1 - 2*2', new Map())).toBe(0);
  expect(calculate('alert(0)', new Map())).toBeNaN();
  expect(calculate('5/0', new Map())).toBeNaN();
  const draft = vi.fn();
  show(
    source({
      type: 'calculator',
      title: 'Area',
      variables: [{ name: 'a', min: 0, max: 10, value: 2 }],
      formula: 'a^2',
    }),
    { draft }
  );
  fireEvent.change(screen.getByLabelText('a number'), { target: { value: 5 } });
  expect(screen.getByText('25')).toBeVisible();
  expect(draft).not.toHaveBeenCalled();
});
it('reconstructs named versions strictly before the current answer and supports pending edits', async () => {
  const html = (body: string) => '\`\`\`html artifact=hero\n<h1>' + body + '</h1>\n\`\`\`';
  const messages = [
    answer('one', html('First')),
    answer('a', html('Second')),
    answer('later', html('Third')),
  ];
  expect(agentVersions(messages, 'a', 'hero', 'html', 'current')).toHaveLength(2);
  expect(agentVersions(messages, 'absent', 'hero', 'html', 'current')).toHaveLength(1);
  show(html('Second'), { messages, incognito: true });
  fireEvent.change(screen.getByLabelText('Artifact version'), { target: { value: '0' } });
  expect(await screen.findByTitle('Offline HTML preview')).toHaveAttribute('sandbox', '');
  expect(screen.getByTitle('Offline HTML preview').getAttribute('srcdoc')).toContain('First');
  fireEvent.click(screen.getByLabelText('Artifact actions'));
  fireEvent.click(screen.getByText('Edit'));
  fireEvent.change(screen.getByLabelText('Edit source'), { target: { value: 'unsaved changes' } });
  expect(screen.getByLabelText('Artifact version')).toBeDisabled();
  fireEvent.click(screen.getByText('Discard edit'));
  expect(screen.getByLabelText('Artifact version')).toBeEnabled();
  fireEvent.click(screen.getByLabelText('Artifact actions'));
  fireEvent.click(screen.getByText('Restore v1'));
  expect(screen.getByLabelText('Artifact version')).toHaveValue('2');
});
it('uses only observed verification outcomes, never prose alone', () => {
  const text = 'Tests passed.';
  const { unmount } = show(text, { mode: 'build', completed: true });
  expect(screen.queryByText(/Build report/)).toBeNull();
  unmount();
  show(text, {
    completed: true,
    mode: 'build',
    outputs: [{ passed: false, path: 'report.json', detail: 'Missing' }],
  });
  expect(screen.getByText(/Build report.*0\/1 passed/)).toBeVisible();
});
it('stages only selected diff hunks after explicit review', () => {
  const apply = vi.fn();
  render(<Compare before={'a\nb\nc\n'} after={'A\nb\nC\n'} lines apply={apply} />);
  fireEvent.click(screen.getByText('A'));
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Use selected changes'));
  expect(apply).toHaveBeenCalledWith('a\nb\nC\n');
});
it('only hands a draft to Build once and uses format hints relevant to the request', () => {
  const token = queueAnswer('Project');
  expect(takeAnswer('other')).toBeUndefined();
  expect(takeAnswer(token)).toBe('Project');
  expect(takeAnswer(token)).toBeUndefined();
  expect(richAnswerInstructions('chart')).toContain('chartType');
  expect(richAnswerInstructions('Thanks')).not.toContain('chartType');
  expect(richAnswerInstructions('chart', 'text')).not.toContain('chartType');
});
it('allows long answers to be collapsed and reopened', () => {
  show('## First\n' + 'Word '.repeat(130) + '\n## Last\nRemaining');
  expect(document.querySelectorAll('details.ra-section')).toHaveLength(2);
  fireEvent.click(screen.getByText('Collapse all'));
  expect(document.querySelectorAll('details.ra-section[open]')).toHaveLength(0);
  fireEvent.click(screen.getByText('Expand all'));
  expect(document.querySelectorAll('details.ra-section[open]')).toHaveLength(2);
});

it.each(['automatic', 'text'] as const)(
  'leaves external images unloaded in private %s answers until a user clicks',
  (display) => {
    show('![Example](https://example.com/image.png)', { display, incognito: true });
    expect(document.querySelector('img')).toBeNull();
    fireEvent.click(screen.getByText('Load image from example.com'));
    expect(screen.getByAltText('Example')).toHaveAttribute('referrerpolicy', 'no-referrer');
  }
);

it('keeps preferences separate by mode and agent and preserves appearance options', async () => {
  const original = useAgentStore.getState();
  const agent = {
    id: 'a',
    name: 'A',
    createdAt: '',
    updatedAt: '',
    appearance: { accentColor: 'blue', chatRichAnswers: 'text' },
  };
  const upsertAgent = vi.fn<typeof original.upsertAgent>(async (config) => {
    const updated = { ...agent, appearance: config.appearance };
    useAgentStore.setState({ agents: [updated] });
    return updated;
  });
  useAgentStore.setState({ agents: [agent], upsertAgent });
  const hook = renderHook(() => [
    useRichPreference('chat', 'a'),
    useRichPreference('build', 'a'),
    useRichPreference('chat', 'b'),
  ]);
  try {
    expect(hook.result.current.map((p) => p.display)).toEqual(['text', 'compact', 'automatic']);
    await act(async () => hook.result.current[1].change('rich'));
    expect(hook.result.current.map((p) => p.display)).toEqual(['text', 'rich', 'automatic']);
    expect(upsertAgent).toHaveBeenCalledWith({
      id: 'a',
      name: 'A',
      appearance: { ...agent.appearance, buildRichAnswers: 'rich' },
    });
  } finally {
    hook.unmount();
    useAgentStore.setState(original);
  }
});
