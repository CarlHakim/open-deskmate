// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useAttachmentStore, useChatAttachmentStore } from '@/stores/attachmentStore';

it('keeps unsent attachments inside their own private composer', () => {
  useAttachmentStore.getState().clearFiles();
  useAttachmentStore.getState().addFiles(['regular-note.txt']);
  const first = renderHook((privateChat: boolean) => useChatAttachmentStore(privateChat), { initialProps: true });
  expect(first.result.current.getState().files).toEqual([]);
  act(() => first.result.current.getState().addFiles(['private-note.txt']));
  first.rerender(false);
  expect(first.result.current.getState().files).toEqual(['regular-note.txt']);
  first.unmount();
  const next = renderHook(() => useChatAttachmentStore(true));
  expect(next.result.current.getState().files).toEqual([]);
  useAttachmentStore.getState().clearFiles();
});
