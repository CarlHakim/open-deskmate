// The web Vite entry aliases only the rich answer controls to this module.
// There is deliberately no general IPC bridge on a paired browser.
import type { WebCall } from './api';
import type { UsageProjectBudgetStatus, UsageProjectBudgetWindow } from '@accomplish/shared';
import { bytes, MAX_FILE_BYTES, MAX_FILES } from './web-state';

type Binding = { call: WebCall; upload: boolean; boards?: { id: string; name: string }[] };
let current: Binding | undefined;
const selected = new Map<string, File>();
export function bindAnswers(binding: Binding) {
  current = binding;
  return () => {
    if (current !== binding) return;
    selected.clear();
    current = undefined;
  };
}
export function takeSelected(names: string[]) {
  const files: File[] = [];
  for (const name of names) {
    const file = selected.get(name);
    if (!file) throw Error('Re-select the attachment on this device.');
    files.push(file);
  }
  return files;
}

export function getAccomplish() {
  if (!current) throw Error('Reconnect to OpenDeskMate to continue.');
  const binding = current;
  return {
    async openExternal(value: string) {
      const url = new URL(value);
      if (['https:', 'http:'].includes(url.protocol)) window.open(url.href, '_blank', 'noopener,noreferrer');
    },
    async readAnswerPreview({ taskId, path }: { taskId: string; path: string }) {
      const response = await binding.call<{ data: string }>('download', { taskId, path });
      if (current !== binding) throw Error('Conversation changed.');
      return bytes(response.data);
    },
    async getBuildTokenBudget(taskId: string) {
      const { budget } = await binding.call<{ budget: { used: number } | null }>('task.pending', { taskId });
      if (!budget) throw Error('No recorded allowance.');
      return budget;
    },
    createUsageProjectWorkItem(input: Record<string, unknown>) {
      return binding.call('work.add', input);
    },
    async listUsageProjects() {
      return (binding.boards || []).map((board) => ({ ...board, status: 'active' }));
    },
    async listUsageProjectBudgetWindows(input?: { projectId?: string }) {
      return (await binding.call<{ windows: UsageProjectBudgetWindow[] }>('work.budget', input)).windows;
    },
    async getUsageProjectBudgetStatus(input?: { projectId?: string }) {
      return (await binding.call<{ statuses: UsageProjectBudgetStatus[] }>('work.budget', input)).statuses;
    },
    async listUsageAssignees() {
      return binding.call('work.assignees');
    },
    selectFiles() {
      if (!binding.upload) throw Error('File uploads are disabled for this device.');
      return new Promise<string[]>((resolve, reject) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.multiple = true;
        input.oncancel = () => resolve([]);
        input.onchange = () => {
          if (current !== binding) return resolve([]);
          const files = Array.from(input.files || []);
          if (files.some((f) => f.size > MAX_FILE_BYTES) || selected.size + files.length > MAX_FILES) {
            reject(Error('Select up to 20 files, each no larger than 24 MiB.'));
            return;
          }
          resolve(
            files.map((file) => {
              let name = file.name;
              for (let i = 2; selected.has(name); i++) name = i + '-' + file.name;
              selected.set(name, file);
              return name;
            })
          );
        };
        input.click();
      });
    },
  };
}
