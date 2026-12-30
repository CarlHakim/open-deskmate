import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { WebBuildReview } from '@shared/types/desk-web';
import { stringField, type WebContext } from './context';
import { projectPath } from './project-path';
import { onDeviceClosed, webChanged } from './events';
import { trustedTools } from './tasks-policy';

type Entry = {
  source: WebContext;
  projectId: string;
  root: string;
  review: WebBuildReview;
  version: string;
  checkAllowance: (viewer: WebContext) => void;
  launch: (check: () => void) => Promise<unknown>;
};

// No prompt, plan, attachment or launch token is ever persisted in the device
// registry. The original submitter owns execution even when the PC approves.
const pending = new Map<string, Entry>();
const outcomes = new Map<string, { deviceId: string; state: 'starting' | 'started' | 'closed'; taskId?: string }>();
function outcome(item: Entry, state: 'starting' | 'started' | 'closed', taskId?: string) {
  const { id } = item.review;
  outcomes.set(id, { deviceId: item.source.deviceId, state, taskId });
  if (outcomes.size > 256) outcomes.delete(outcomes.keys().next().value!);
  setTimeout(() => outcomes.delete(id), 20 * 60_000).unref?.();
  webChanged();
}
function remove(id: string) {
  if (pending.delete(id)) webChanged();
}
function prune() {
  for (const [id, item] of pending) if (!item.source.active() || item.review.expires <= Date.now()) remove(id);
}
onDeviceClosed((device) => {
  for (const [id, item] of pending) if (item.source.deviceId === device) remove(id);
  for (const [id, item] of outcomes) if (item.deviceId === device) outcomes.delete(id);
});

function version(root: string, files: string[]) {
  return JSON.stringify(
    files.map((file) => {
      const stat = fs.lstatSync(projectPath(root, file, true), { bigint: true, throwIfNoEntry: false });
      if (!stat) return null;
      if (!stat.isFile()) throw Error('Choose individual files for the Build plan.');
      return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].map(String);
    })
  );
}

export function offerPlan(
  source: WebContext,
  projectId: string,
  plan: Omit<WebBuildReview, 'id' | 'expires' | 'unrestricted' | 'project'>,
  launch: Entry['launch'],
  checkAllowance: Entry['checkAllowance']
) {
  source.require('build', 'files', 'edit');
  prune();
  const { root, agentId } = source.project(projectId);
  const project = source.projects().find((p) => p.id === projectId && p.agentId === agentId);
  if (!project || pending.size >= 24) throw Error('Check pending plans and project access on the PC.');
  if ([...pending.values()].some((entry) => entry.projectId === projectId && entry.review.prompt === plan.prompt))
    throw Error('This request already has a plan awaiting review. Check pending plans before trying again.');
  const id = randomUUID();
  const review = {
    ...plan,
    id,
    expires: Date.now() + 15 * 60_000,
    project: project.name,
    unrestricted: trustedTools(source),
  };
  pending.set(id, { source, projectId, root, review, version: version(root, plan.files), launch, checkAllowance });
  setTimeout(prune, 15 * 60_000 + 1).unref?.();
  webChanged();
  return { reviewId: id };
}

function allowed(item: Entry, viewer?: WebContext) {
  const { source, projectId, root, review } = item;
  try {
    source.require('build', 'files', 'edit');
    if (source.project(projectId).root !== root) return false;
    if (!viewer) return true; // Verified Electron main frame only.
    viewer.require('build', 'files');
    if (viewer.project(projectId).root !== root) return false;
    if (viewer.deviceId === source.deviceId) return true;
    viewer.require('approve', 'edit');
    item.checkAllowance(viewer);
    if (review.attachments.length) viewer.require('upload');
    return !review.unrestricted || trustedTools(viewer);
  } catch {
    return false;
  }
}

export function desktopPlans() {
  prune();
  return [...pending.values()].filter((item) => allowed(item)).map((item) => item.review);
}

export async function scopeAction(viewer: WebContext | undefined, op: string, input: Record<string, unknown>) {
  prune();
  viewer?.require('build', 'files');
  if (op === 'scope.list') {
    return [...pending.values()]
      .filter((item) => allowed(item, viewer))
      .map(({ source, review }) => ({
        id: review.id,
        project: review.project,
        expires: review.expires,
        own: source.deviceId === viewer?.deviceId,
      }));
  }
  const id = stringField(input.id);
  const item = pending.get(id);
  if (op === 'scope.result') {
    if (item && item.source.deviceId === viewer?.deviceId) return { state: 'pending' };
    const result = outcomes.get(id);
    return result && result.deviceId === viewer?.deviceId
      ? { state: result.state, taskId: result.taskId }
      : { state: 'closed' };
  }
  const current = () => {
    if (!item || item.review.expires <= Date.now() || !allowed(item, viewer))
      throw Error('This plan is no longer available. Check the latest Build history and device access.');
  };
  if (!item) throw Error('This plan was handled, withdrawn or expired. Refresh Build history.');
  current();
  if (op === 'scope.read') return item.review;
  if (input.confirm !== true) throw Error('Review the plan and confirm this decision.');
  if (op === 'scope.dismiss') {
    remove(id);
    outcome(item, 'closed');
    return { dismissed: true };
  }
  if (op !== 'scope.run') throw Error('Unknown Build plan decision.');
  viewer?.require('approve', 'edit');
  if (viewer) item.checkAllowance(viewer);
  // Consume before any await. The general action receipt handles lost responses.
  remove(id);
  const check = () => {
    current();
    item.checkAllowance(item.source);
    if (version(item.root, item.review.files) !== item.version)
      throw Error('A file in this plan changed. Inspect the project and submit a fresh plan.');
  };
  try {
    check();
    outcome(item, 'starting');
    const result = (await item.launch(check)) as { taskId: string };
    outcome(item, 'started', result.taskId);
    return result;
  } catch (error) {
    outcome(item, 'closed');
    throw error;
  }
}
