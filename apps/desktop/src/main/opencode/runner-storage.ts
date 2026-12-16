import { app } from 'electron';
import path from 'node:path';

export type Plan = 'chatgpt-plan' | 'google-ai-plan';

export function isPlan(id: string): id is Plan {
  return id === 'chatgpt-plan' || id === 'google-ai-plan';
}

export function subscriptionProfile(id: Plan): string {
  return path.join(app.getPath('userData'), 'subscription-runtime', id);
}

// Subscription runners clear inherited OpenCode variables and set their own
// XDG data home. Never use another profile as a fallback for a missing session.
export function runnerDatabase(provider = '', cwd?: string): string {
  if (isPlan(provider)) return path.join(subscriptionProfile(provider), 'data', 'opencode', 'opencode.db');
  const base = cwd || app.getPath('temp');
  if (process.env.OPENCODE_DB) return path.resolve(base, process.env.OPENCODE_DB);
  const data = process.env.XDG_DATA_HOME || path.join(app.getPath('home'), '.local', 'share');
  return path.resolve(base, data, 'opencode', 'opencode.db');
}
