import { createContext, useContext } from 'react';
import { useAgentStore } from '@/stores/agentStore';
import { create } from 'zustand';
import type { TaskMessage, TaskResult, BuildQualityCheckRun } from '@accomplish/shared';

export type RichMode = 'chat' | 'build';
export const displays = { automatic: 'Automatic', rich: 'Rich', compact: 'Compact', text: 'Text only' };
export type Display = keyof typeof displays;
const usePending = create<{ values: Record<string, Display | undefined> }>(() => ({ values: {} }));
export function useRichPreference(mode: RichMode, agent?: string | null) {
  const field = mode === 'build' ? 'buildRichAnswers' : 'chatRichAnswers';
  const fallback = mode === 'build' ? 'compact' : 'automatic';
  const key = mode + ':' + (agent || 'default');
  const pending = usePending((s) => s.values[key]);
  const saved = useAgentStore((s) => s.agents.find((a) => a.id === agent)?.appearance?.[field]);
  const display: Display =
    pending ?? (saved && Object.hasOwn(displays, saved) ? (saved as Display) : fallback);
  const set = (value?: Display) => usePending.setState((s) => ({ values: { ...s.values, [key]: value } }));
  return {
    display,
    change(value: string) {
      if (!Object.hasOwn(displays, value)) return;
      const store = useAgentStore.getState();
      const profile = store.agents.find((a) => a.id === agent);
      set(value as Display);
      if (!profile) return;
      void store
        .upsertAgent({
          id: profile.id,
          name: profile.name,
          appearance: { ...profile.appearance, [field]: value },
        })
        .catch(() => {
          /* store surfaces the save error */
        })
        .finally(() => {
          if (usePending.getState().values[key] === value) set();
        });
    },
  };
}

export interface RichTools {
  build?: (answer: string | { language: string; source: string; title: string }) => Promise<void>;
  editor?: { path: string; content: string; stage: (value: string) => void };
  previewAnswer?: (language: string, source: string, title: string) => void;
  projectFile?: { workspace: string; create: (name: string, source: string) => Promise<void> };
  previewProject?: () => void;
  review?: () => void;
  check?: () => void;
  undo?: () => void;
  completed?: boolean;
  checks?: BuildQualityCheckRun;
  changes?: { files: { relativePath: string }[]; totalAddedLines: number; totalDeletedLines: number };
  outputs?: TaskResult['buildDeliverableChecks'];
  budgetId?: string;
}
export interface RichContextValue extends RichTools {
  taskId: string;
  session: string;
  mode: RichMode;
  display: Display;
  messages: TaskMessage[];
  incognito: boolean;
  draft?: (prompt: string) => void;
  saveSelection?: (id: string, value: string) => void;
  save?: (value: string) => void;
}
export const RichContext = createContext<RichContextValue>({
  taskId: '',
  session: '',
  mode: 'chat',
  display: 'automatic',
  messages: [],
  incognito: false,
});
export const useRichAnswer = () => useContext(RichContext);

// Only pass an opaque reference through navigation. Never store drafts in URLs or browser history.
export type AnswerProject = { prompt: string; source: string; language: string; title: string; agentId?: string };
export type AnswerTransfer = string | AnswerProject;
let pending: { id: string; prompt: AnswerTransfer; until: number } | undefined;
export function queueAnswer(prompt: AnswerTransfer) {
  const id = crypto.randomUUID();
  pending = { id, prompt, until: Date.now() + 120000 };
  window.setTimeout(() => {
    if (pending?.id === id) pending = undefined;
  }, 120000);
  return id;
}
export function takeAnswer(id: unknown) {
  if (!pending || pending.id !== id) return;
  const entry = pending;
  pending = undefined;
  if (entry.until >= Date.now()) return entry.prompt;
}

export function downloadText(value: string, filename: string, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([value], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.replace(/[^\w.-]/g, '_').slice(0, 120);
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}
