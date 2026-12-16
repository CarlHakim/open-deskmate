import { create } from 'zustand';
import type { PermissionRequest } from '@accomplish/shared';

type Questions = {
  byTask: ReadonlyMap<string, PermissionRequest>;
  show: (request: PermissionRequest) => void;
  close: (requestId: string) => void;
};

export const useAgentQuestionStore = create<Questions>(set => ({
  byTask: new Map(),
  show: request => set(state => ({ byTask: new Map(state.byTask).set(request.taskId, request) })),
  close: requestId => set(state => {
    const question = [...state.byTask.values()].find(request => request.id === requestId);
    if (!question) return state;
    const byTask = new Map(state.byTask);
    byTask.delete(question.taskId);
    return { byTask };
  }),
}));

export function useAgentQuestionForTask(taskId: string | null | undefined) {
  return useAgentQuestionStore(state => taskId ? state.byTask.get(taskId) : undefined);
}
