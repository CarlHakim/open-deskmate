import { expect, it, vi } from 'vitest';
import { nativeAnswerImages } from '@main/opencode/answer-images';
import { toTaskMessage } from '@main/runtime/task-runtime-messaging';

vi.mock('electron', () => ({ BrowserWindow: {} }));
vi.mock('@main/store/taskHistory', () => ({ addTaskActivity: vi.fn(), addTaskMessage: vi.fn() }));

const part = { type: 'file', mime: 'image/png', url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB', filename: 'output.png' };
it('keeps bounded, deduplicated native rasters only', () => {
  expect(nativeAnswerImages([part, part])).toEqual([{ type: 'image', data: part.url, label: part.filename }]);
  expect(nativeAnswerImages([{ ...part, role: 'user' }, { ...part, source: {} }, { ...part, mime: 'image/svg+xml' },
    { ...part, url: 'file:///input.png' }, { ...part, url: 'data:image/png;base64,ZmFrZQ==' },
    { ...part, url: part.url + 'A'.repeat(8000000) }])).toEqual([]);
});
it('adds images without replacing the assistant response', () => {
  expect(toTaskMessage({ type: 'file', part })).toMatchObject({ type: 'assistant', attachments: [{ type: 'image', data: part.url }] });
  expect(toTaskMessage({ type: 'text', part: { text: 'Ready', attachments: [part] } } as any))
    .toMatchObject({ content: 'Ready', attachments: [{ type: 'image', data: part.url }] });
});
it('keeps images on successful tools only and never duplicates an existing attachment', () => {
  const frame = (output: string, status = 'completed') => ({ type: 'tool_use', part: { tool: 'image', state: { output, status, attachments: [part] } } }) as any;
  expect(toTaskMessage(frame('Done'))).toMatchObject({ type: 'tool', content: 'Done', attachments: [{ type: 'image', data: part.url }] });
  expect(toTaskMessage(frame('Error', 'error'))?.attachments).toBeUndefined();
  expect(toTaskMessage(frame(part.url))?.attachments).toHaveLength(1);
});
