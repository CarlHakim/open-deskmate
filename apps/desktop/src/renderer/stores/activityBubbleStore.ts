import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type ConversationMode = 'chat' | 'build';
export type ActivityBubbleVisibility = 'always' | 'while-working' | 'never';

type ActivityBubbleState = {
  visibility: Record<string, ActivityBubbleVisibility>;
  setVisibility: (mode: ConversationMode, agentId: string, value: ActivityBubbleVisibility) => void;
};

const preferenceKey = (mode: ConversationMode, agentId: string) => `${mode}:${agentId}`;

const useActivityBubbleStore = create<ActivityBubbleState>()(persist(set => ({
  visibility: {},
  setVisibility: (mode, agentId, value) => set(state => ({
    visibility: { ...state.visibility, [preferenceKey(mode, agentId)]: value },
  })),
}), {
  name: 'deskmate-activity-bubbles-v1',
  partialize: ({ visibility }) => ({ visibility }),
}));

export function normalizeActivityBubbleVisibility(value: unknown): ActivityBubbleVisibility {
  return value === 'while-working' || value === 'never' ? value : 'always';
}

export function useActivityBubbleVisibility(mode: ConversationMode, agentId?: string | null) {
  return useActivityBubbleStore(state => normalizeActivityBubbleVisibility(state.visibility[preferenceKey(mode, agentId || 'main')]));
}

export const setActivityBubbleVisibility = (mode: ConversationMode, agentId: string | null | undefined, value: ActivityBubbleVisibility) =>
  useActivityBubbleStore.getState().setVisibility(mode, agentId || 'main', value);
