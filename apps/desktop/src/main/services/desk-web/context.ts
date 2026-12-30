import type { StoredTask } from '../../store/taskHistory';
import type { WebProject } from '@shared/types/desk-web';

export interface WebContext {
  deviceId: string;
  grants: string[];
  project(id: string): { root: string; agentId: string };
  projects(): WebProject[];
  require(...grants: string[]): void;
  active(): boolean;
  visible(task: StoredTask): boolean;
  privateTask(id: string): void;
  upload(id: string): string;
  ownsUpload?(path: string): boolean;
}

export function stringField(input: unknown, limit = 256, allowEmpty = false): string {
  if (typeof input !== 'string' || input.length > limit || (!allowEmpty && !input.trim()) || input.includes('\0'))
    throw new Error('Provide valid text up to ' + limit.toLocaleString() + ' characters.');
  return input;
}
