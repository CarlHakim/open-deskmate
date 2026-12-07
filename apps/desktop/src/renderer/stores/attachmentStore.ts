import { create } from 'zustand';
import { useState } from 'react';

interface AttachmentState {
  files: string[];
  addFiles: (files: string[]) => void;
  removeFile: (filePath: string) => void;
  clearFiles: () => void;
}

const createAttachments = () => create<AttachmentState>((set) => ({
  files: [],
  addFiles: (files: string[]) => {
    const unique = Array.from(new Set(files.filter((f) => typeof f === 'string' && f.trim().length > 0)));
    set((state) => ({
      files: Array.from(new Set([...state.files, ...unique])),
    }));
  },
  removeFile: (filePath: string) => {
    set((state) => ({
      files: state.files.filter((f) => f !== filePath),
    }));
  },
  clearFiles: () => {
    set({ files: [] });
  },
}));

export const useAttachmentStore = createAttachments();

/** Private composers never read or write the regular chat's attachment queue. */
export function useChatAttachmentStore(privateChat: boolean) {
  const [privateStore] = useState(createAttachments);
  return privateChat ? privateStore : useAttachmentStore;
}
