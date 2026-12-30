import { createHash, randomUUID } from 'node:crypto';
import type { AgentProfile, Folder } from '@accomplish/shared';
import { statfsSync } from 'node:fs';
import { app } from 'electron';
import Store from 'electron-store';
import Cron from 'croner';
import { listAgents } from '../../store/agents';
import { nativeAnswerImages } from '../../opencode/answer-images';
import { getRecordedTaskModel } from '../../store/tokenUsage';
import {
  findBuildSessionForTask,
  renameBuildTaskSession,
  setPinnedBuildTaskSession,
  archiveBuildTaskSession,
  deleteBuildTaskSession,
} from '../../store/buildTaskHistory';
import { notifyWebBuildChange, notifyWebFolderChange } from './tasks-window';
import { getTaskModelOverride } from '../../store/taskModelOverrides';
import { getSelectedModel } from '../../store/appSettings';
import { getTaskList, deleteTask, updateTaskSummary, type StoredTask } from '../../store/taskHistory';
import { changePrompt, promptCatalog } from './prompts';
import { listSchedules } from '../../store/schedules';
import { listAppConnectorExtensionConfigs } from '../../store/appConnectorExtensions';
import { listGatewayConnectorExtensionConfigs } from '../../store/gatewayConnectorExtensions';
import {
  createFolder,
  updateFolder,
  deleteFolder,
  getFoldersForAgent,
  setTaskFolder,
  getTaskFolderAssignments,
} from '../../store/folderStore';
import { listUsageProjects, createUsageProjectWorkItem, createUsageProject } from '../../store/usageProjects';
import { webModelCatalog } from './models';
import { getUsageSummary } from '../usage-summary';
import { markWebchatActivity } from '../user-presence';
import { stringField, type WebContext } from './context';
import { createProject, uploadFile, downloadFile, visibleTask, projectFor } from './workspaces';
import { trustedTools } from './tasks-policy';
import { messageView, resultView } from './message-view';
import { conversationIndex } from './build-history';
import { getAgentContext, composeAgentSystemPromptAppend } from '../agent-context';

type Details = { pinned?: boolean; archived?: boolean; useful?: string[] };
const store = new Store<{ details: Record<string, Details> }>({
  name: 'web-conversations',
  defaults: { details: {} },
});
const drafts = new Map<string, { text: string; version: number }>();
function persistent(ctx: WebContext, id: unknown) {
  const task = visibleTask(ctx, id);
  if (task.privacyMode === 'incognito') throw new Error('This action is unavailable in Incognito.');
  return task;
}

function overview(task: StoredTask, ctx: WebContext, details: Record<string, Details>, listing = false) {
  const { pinned, archived, useful } = details[task.id] || {};
  const title =
    task.summary?.trim().slice(0, 180) ||
    (listing && !task.buildMode ? task.prompt.trim().split('\n', 1)[0].slice(0, 100) : undefined);
  return {
    id: task.id,
    status: task.status,
    agentId: task.agentId,
    prompt: listing ? '' : task.prompt,
    title,
    ...(listing ? {} : { summary: task.summary, useful }),
    messages: [],
    createdAt: task.createdAt,
    startedAt: task.startedAt,
    completedAt: task.completedAt,
    buildMode: task.buildMode,
    usageProjectId: task.usageProjectId,
    privacyMode: task.privacyMode,
    projectId: task.buildMode || task.workingDirectory ? projectFor(task, ctx.projects())?.id : undefined,
    pinned,
    archived,
  };
}

// Only opaque local gallery keys and colors go into the catalog. Uploaded
// pictures are fetched on demand and are never resolved as a URL or PC path.
const avatarKey = /^(?:[A-Za-z][A-Za-z0-9_-]*|character:v1:[a-z0-9-]+|builder:v1:[a-z]+(?::[a-z]+){4})$/;
const avatarColor = /^#(?:[\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i;
const backgroundKey = /^[a-z0-9][a-z0-9-]{0,79}$/;

function uploadedAvatar(agent: AgentProfile) {
  const raw = agent.avatarImageDataUrl;
  if (typeof raw !== 'string' || raw.length > 1_000_000) return;
  const url = raw.replace(/[\r\n]/g, '');
  if (!nativeAnswerImages([{ type: 'image', url }]).length) return;
  const id = createHash('sha256').update(agent.id).update('\0').update(url).digest('hex').slice(0, 32);
  return { id, url };
}

function agentAppearance(agent: AgentProfile) {
  const { avatar, avatarColor: color } = agent;
  const background = agent.appearance?.chatBackgroundId;
  return {
    avatar: typeof avatar === 'string' && avatar.length <= 64 && avatarKey.test(avatar) ? avatar : undefined,
    avatarColor: typeof color === 'string' && avatarColor.test(color) ? color : undefined,
    chatBackgroundId: typeof background === 'string' && backgroundKey.test(background) ? background : undefined,
    avatarImageId: uploadedAvatar(agent)?.id,
  };
}

function catalog(ctx: WebContext) {
  const disk = statfsSync(app.getPath('userData'));
  const defaultModel = getSelectedModel()?.model;
  const connectors = [...listAppConnectorExtensionConfigs(), ...listGatewayConnectorExtensionConfigs()];
  return {
    agents: listAgents().map((a) => ({
      id: a.id,
      name: a.name,
      model: a.selectedModel?.model ?? defaultModel,
      ...agentAppearance(a),
    })),
    models: webModelCatalog(),
    projects: ctx.projects(),
    boards: listUsageProjects().map(({ id, name }) => ({ id, name })),
    ...promptCatalog(ctx),
    schedules: listSchedules().map(({ id, name, enabled, agentId, cron, prompt, timezone }) => ({
      id,
      name,
      enabled,
      agentId,
      cron,
      ...(trustedTools(ctx) ? { prompt, timezone } : {}),
    })),
    connectors: [...new Set(connectors.filter((c) => c.enabled).map((c) => c.id))],
    diskFree: disk.bavail * disk.bsize,
    uptime: Math.round(process.uptime()),
    usage: getUsageSummary('day'),
  };
}

const folderIcon = /^[A-Za-z][A-Za-z0-9]{0,47}$/;
const folderColor = /^#[\da-f]{6}$/i;

function folderView(folder: Folder, tasks: string[]) {
  // Cover assignments too. Deleting a folder unfiles every conversation in it.
  const version = createHash('sha256')
    .update(JSON.stringify([folder, tasks.sort()]))
    .digest('hex');
  return {
    id: folder.id,
    name: folder.name,
    icon: folder.icon && folderIcon.test(folder.icon) ? folder.icon : 'Folder',
    color: folder.color && folderColor.test(folder.color) ? folder.color : undefined,
    version,
  };
}

function conversationFolders(ctx: WebContext, op: string, input: Record<string, unknown>) {
  if (op !== 'folders') ctx.require('history');
  const agent = stringField(input.agentId);
  if (!listAgents().some((a) => a.id === agent)) throw new Error('Unknown agent.');
  const folders = getFoldersForAgent(agent);
  const task = op === 'folder.assign' || (op === 'folder.create' && input.taskId !== undefined)
    ? persistent(ctx, stringField(input.taskId))
    : undefined;
  if (task) {
    if (task.agentId !== agent) throw new Error('Choose a conversation for this agent.');
    if (op === 'folder.create' && task.buildMode) throw new Error('Choose a Chat Mode conversation.');
    if (op === 'folder.assign') {
      const folder = input.folderId === null ? null : stringField(input.folderId);
      if (folder && !folders.some((f) => f.id === folder)) throw new Error('Unknown folder.');
      ctx.require('history', ...(task.buildMode ? ['build'] : []));
      setTaskFolder(task.id, folder);
      return true;
    }
  }
  const assignments = getTaskFolderAssignments();
  const byFolder = new Map(folders.map((f) => [f.id, [] as string[]]));
  for (const [task, folder] of Object.entries(assignments)) byFolder.get(folder)?.push(task);
  if (op === 'folders') {
    return {
      folders: folders.map((f) => folderView(f, byFolder.get(f.id)!)),
      assignments: Object.fromEntries(
        getTaskList(agent)
          .filter((t) => t.agentId === agent && byFolder.has(assignments[t.id]) && ctx.visible(t))
          .map((t) => [t.id, assignments[t.id]])
      ),
    };
  }
  const existing = op === 'folder.create' ? undefined : folders.find((f) => f.id === input.folderId);
  if (op !== 'folder.create') {
    if (!existing || folderView(existing, byFolder.get(existing.id)!).version !== input.version)
      throw new Error('This folder changed. Refresh and review it again.');
    if (op === 'folder.delete') {
      if (input.confirm !== true) throw new Error('Confirm folder deletion.');
      for (const task of getTaskList(agent)) {
        if (assignments[task.id] !== existing.id) continue;
        if (!ctx.visible(task)) throw new Error('This folder contains conversations outside this device’s access.');
        if (task.buildMode) ctx.require('build');
      }
      deleteFolder(existing.id);
      return true;
    }
  }
  const name = stringField(input.name, 100).trim();
  const icon = input.icon === undefined ? existing?.icon : stringField(input.icon, 48);
  const color =
    input.color === null ? undefined : input.color === undefined ? existing?.color : stringField(input.color, 7);
  if ((icon && !folderIcon.test(icon)) || (color && !folderColor.test(color)))
    throw new Error('Choose a valid folder icon and colour.');
  ctx.require('history');
  const updated =
    op === 'folder.create'
      ? createFolder({ name, icon, color }, agent, task?.id)
      : updateFolder(existing!.id, { name, icon, color });
  if (!updated) throw new Error('This folder is unavailable.');
  return folderView(updated, task ? [task.id] : byFolder.get(updated.id) ?? []);
}

export async function content(ctx: WebContext, op: string, input: Record<string, unknown>): Promise<unknown> {
  ctx.require();
  switch (op) {
    case 'activity':
      markWebchatActivity();
      return true;
    case 'catalog':
      return catalog(ctx);
    case 'agent.avatar': {
      const agentId = stringField(input.agentId, 64);
      const imageId = stringField(input.avatarImageId, 32);
      const agent = listAgents().find((a) => a.id === agentId);
      const image = agent && uploadedAvatar(agent);
      if (!image || image.id !== imageId) throw Error('This agent picture is no longer available.');
      return image.url;
    }
    case 'context': {
      const { preparePayloadForSend } = await import('../context/prepare-payload');
      const task = input.taskId ? visibleTask(ctx, input.taskId) : undefined;
      ctx.require(task?.buildMode ? 'build' : 'chat');
      const agentId = stringField(input.agentId);
      const context = getAgentContext(agentId);
      if (agentId !== context.agentId || (task && task.agentId !== agentId))
        throw new Error('Choose an active agent.');
      const preview = await preparePayloadForSend({
        agentId,
        taskId: task?.id,
        sessionFilePath: task?.sessionFilePath,
        userMessage: stringField(input.prompt ?? '', 100000, true),
        buildMode: task?.buildMode,
        baseSystemPromptAppend: composeAgentSystemPromptAppend({
          agent: context.agent,
          agentSystemPromptAppend: context.systemPromptAppend,
        }),
        privacyMode: task?.privacyMode ?? (input.privacyMode === 'incognito' ? 'incognito' : 'normal'),
        requireApiKey: false,
        previewOnly: true,
      });
      return {
        model: preview.model,
        usedPct: preview.context.usedPct,
        safeRemainingForReply: preview.context.safeRemainingForReply,
      };
    }
    case 'history': {
      const details = store.get('details');
      const agentId = stringField(input.agentId);
      if (!listAgents().some((a) => a.id === agentId)) throw Error('Unknown agent.');
      const rows = conversationIndex(ctx, agentId);
      const alerts = rows.some(({ task }) => task.status === 'waiting_permission' || task.status === 'running')
        ? (await import('./tasks-control')).taskRequestAlerts
        : undefined;
      ctx.require();
      return rows.map(({ task: t, session }) => {
        const view = overview(t, ctx, details, true);
        const archived = session ? session.lifecycleStatus === 'archived' : view.archived;
        const pendingAlerts = !archived && alerts?.(t);
        return {
          ...view,
          ...(session && {
            title: session.title.slice(0, 120),
            pinned: !!session.pinned,
            archived,
            lastActivityAt: session.lastActivityAt,
          }),
          // An explicit empty list tells Web that a saved waiting state no
          // longer has a live prompt. Older hosts sent only the status.
          ...(pendingAlerts && (pendingAlerts.length || t.status === 'waiting_permission') ? { pendingAlerts } : {}),
        };
      });
    }
    case 'media': {
      const task = visibleTask(ctx, input.taskId);
      const id = stringField(input.messageId);
      const message = task.messages.find((item) => item.id === id);
      if (!message) throw Error('This message is unavailable.');
      return message.attachments ?? [];
    }
    case 'read': {
      const t = visibleTask(ctx, input.taskId);
      const end = input.before === undefined ? t.messages.length : Number(input.before);
      if (!Number.isSafeInteger(end) || end < 0 || end > t.messages.length) throw new Error('Invalid page.');
      const offset = Math.max(0, end - 60);
      const view = overview(t, ctx, store.get('details'));
      const model =
        getTaskModelOverride(t.id)?.model ??
        (t.privacyMode === 'incognito' ? undefined : getRecordedTaskModel(t.id));
      const task = {
        ...view,
        model,
        messages: t.messages.slice(offset, end).map((m) => messageView(m, input.lowData === true)),
        activity: t.activity?.map(({ id, kind, title, detail, status, timestamp }) => ({
          id,
          kind,
          title,
          detail,
          status,
          timestamp,
        })),
        buildDeliverables: t.buildDeliverables,
        buildRequestId: t.buildRequestId,
        buildWorkspaceRelativePath: t.buildWorkspaceRelativePath,
        result: resultView(t.result),
      };
      return { task, offset, projectId: view.projectId };
    }
    case 'draft':
    case 'saveDraft': {
      ctx.require('chat');
      const task = persistent(ctx, input.taskId);
      const current = drafts.get(task.id) ?? { text: '', version: 0 };
      if (op === 'draft') return current;
      if (input.version !== current.version)
        throw new Error('The draft changed on another device. Keep your text and review the other draft.');
      const next = { text: stringField(input.text, 200000, true), version: current.version + 1 };
      drafts.set(task.id, next);
      return next;
    }
    case 'organize':
    case 'delete': {
      ctx.require('history');
      const task = persistent(ctx, input.taskId);
      if (task.buildMode) ctx.require('build');
      const session = task.buildMode ? findBuildSessionForTask(task) : null;
      const details = store.get('details');
      if (op === 'delete') {
        if (input.confirm !== true || ['running', 'queued', 'waiting_permission'].includes(task.status))
          throw new Error('Stop the task and confirm deletion first.');
        if (session) {
          if (session.runs.some((run) => run.taskId && run.taskId !== task.id))
            throw new Error('This Build session also contains other runs. Review and remove it on the PC.');
          deleteBuildTaskSession({ sessionId: session.id });
        }
        deleteTask(task.id);
        delete details[task.id];
        drafts.delete(task.id);
        setTaskFolder(task.id, null);
      } else {
        const updated = details[task.id] ?? {};
        if (typeof input.pinned === 'boolean') updated.pinned = input.pinned;
        if (typeof input.archived === 'boolean') updated.archived = input.archived;
        if (session) {
          const sessionId = session.id;
          if (input.title !== undefined)
            renameBuildTaskSession({ sessionId, title: stringField(input.title, 120) });
          if (typeof input.pinned === 'boolean') setPinnedBuildTaskSession({ sessionId, pinned: input.pinned });
          if (typeof input.archived === 'boolean') archiveBuildTaskSession({ sessionId, archived: input.archived });
        }
        if (input.title !== undefined) updateTaskSummary(task.id, stringField(input.title, 180));
        details[task.id] = updated;
      }
      store.set('details', details);
      if (session) notifyWebBuildChange(session.agentId);
      return true;
    }
    case 'upload':
      return uploadFile(ctx, input);
    case 'download':
      return downloadFile(ctx, input);
    case 'newProject':
      return createProject(ctx, input);
    case 'savePrompt':
    case 'prompt.import':
    case 'prompt.category':
    case 'prompt.delete':
      return changePrompt(ctx, op, input);
    case 'usage': {
      const { period } = input;
      if (period !== 'day' && period !== 'week' && period !== 'month')
        throw new Error('Choose a valid usage period.');
      return getUsageSummary(period);
    }
    case 'folders':
      return conversationFolders(ctx, op, input);
    case 'folder.create':
    case 'folder.update':
    case 'folder.delete':
    case 'folder.assign': {
      const result = conversationFolders(ctx, op, input);
      notifyWebFolderChange();
      return result;
    }
    case 'work.add': {
      ctx.require('chat');
      const item = createUsageProjectWorkItem(
        {
          usageProjectId: stringField(input.usageProjectId),
          title: stringField(input.title, 180),
          description: input.description ? stringField(input.description, 10000) : '',
          startDate: input.startDate ? stringField(input.startDate, 30) : null,
          dueDate: input.dueDate ? stringField(input.dueDate, 30) : null,
          sourceId: input.sourceId ? persistent(ctx, input.sourceId).id : undefined,
          sourceType: input.sourceId ? 'chat_task' : 'manual',
        },
        true
      );
      return { id: item.id };
    }
    case 'answer.save': {
      ctx.require('chat');
      const task = persistent(ctx, input.taskId);
      const answer = task.messages.find((m) => m.id === input.messageId && m.type === 'assistant');
      if (!answer) throw new Error('Choose an assistant answer.');
      if (input.kind === 'useful') {
        const details = store.get('details');
        const d = details[task.id] ?? {};
        const ids = new Set(d.useful);
        ids.has(answer.id) ? ids.delete(answer.id) : ids.add(answer.id);
        details[task.id] = { ...d, useful: [...ids] };
        store.set('details', details);
        return { useful: ids.has(answer.id) };
      }
      if (input.kind === 'skill') {
        const { generateUserSkillFromTask } = await import('../skill-workflow-generator');
        ctx.require('trusted', 'execute', 'increase');
        const result = await generateUserSkillFromTask({ taskId: task.id, agentId: task.agentId });
        return { ok: result.ok };
      }
      if (input.kind !== 'scrapbook') throw new Error('Unknown answer action.');
      const title = stringField(input.title || task.summary || 'Saved answer', 180);
      const text = stringField(input.text || answer.content, 100000);
      const usageProjectId = input.usageProjectId
        ? stringField(input.usageProjectId)
        : task.usageProjectId ||
          listUsageProjects().find((p) => p.name === 'Web scrapbook')?.id ||
          createUsageProject({ name: 'Web scrapbook' }).id;
      const item = createUsageProjectWorkItem(
        {
          usageProjectId,
          title,
          sourceType: task.buildMode ? 'build_session' : 'chat_task',
          sourceId: task.id,
          tags: ['scrapbook'],
          notes: [{ id: randomUUID(), title, text, createdAt: new Date().toISOString() }],
        },
        true
      );
      return { id: item.id };
    }
    case 'schedule.save':
    case 'schedule.run':
    case 'schedule.delete':
    case 'schedule.toggle': {
      const { toggleSchedule, upsertSchedule, removeSchedule, runScheduleNow } = await import('../scheduler');
      ctx.require('chat', 'trusted', 'execute', 'send', 'subagents', 'increase');
      if (!trustedTools(ctx)) throw new Error('Schedules use PC tools. Use a fully trusted device.');
      const id = input.id ? stringField(input.id) : undefined;
      if ((!id && op !== 'schedule.save') || (id && !listSchedules().some((s) => s.id === id)))
        throw new Error('Schedule not found.');
      if (op === 'schedule.run' || op === 'schedule.delete') {
        if (input.confirm !== true) throw new Error('Confirm this schedule action.');
        if (op === 'schedule.run') runScheduleNow(id!);
        else removeSchedule(id!);
        return true;
      }
      if (typeof input.enabled !== 'boolean') throw new Error('Choose an enabled state.');
      if (op === 'schedule.save') {
        const agentId = stringField(input.agentId);
        if (!listAgents().some((a) => a.id === agentId)) throw new Error('Unknown agent.');
        const cron = stringField(input.cron, 120).trim();
        const timezone = input.timezone ? stringField(input.timezone, 80) : undefined;
        if (cron.split(/\s+/).length !== 5) throw new Error('Use a five-part schedule with minute precision.');
        const check = new Cron(cron, { paused: true, timezone });
        try {
          if (!check.nextRun()) throw new Error('This schedule has no future runs.');
        } finally {
          check.stop();
        }
        return {
          id: upsertSchedule(
            {
              name: stringField(input.name, 120),
              prompt: stringField(input.prompt, 100000),
              cron,
              timezone,
              agentId,
              enabled: input.enabled,
            },
            id
          ).id,
        };
      }
      toggleSchedule(id!, input.enabled);
      return true;
    }
    default:
      throw new Error('Unknown web request.');
  }
}
