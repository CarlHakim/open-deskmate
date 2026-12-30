import { randomUUID, createHash } from 'node:crypto';
import type { UsageProjectWorkItem } from '@accomplish/shared';
import {
  createUsageProject,
  getUsageProject,
  updateUsageProject,
  archiveUsageProject,
  listUsageProjectWorkItems,
  archiveUsageProjectWorkItem,
  createUsageAssignee,
  updateUsageAssignee,
  archiveUsageAssignee,
  createUsageProjectBudgetWindow,
  updateUsageProjectBudgetWindow,
  deleteUsageProjectBudgetWindow,
  createUsageProjectKanbanColumn,
  updateUsageProjectKanbanColumn,
  deleteUsageProjectKanbanColumn,
  listUsageAssignees,
  listUsageProjects,
  listUsageProjectBudgetWindows,
  findUsageProjectWorkItem,
  listUsageProjectKanbanColumns,
  updateUsageProjectWorkItem,
} from '../../store/usageProjects';
import { refreshWorkboardEvidence, validateAcceptanceEvidence } from '../workboard-acceptance';
import { checklistUpdate, itemLists } from './workboard-checklists';
import { stringField, type WebContext } from './context';
import { trustedTools } from './tasks-policy';

const revision = (item: unknown) => createHash('sha256').update(JSON.stringify(item)).digest('hex');

function date(input: unknown) {
  if (!input) return null;
  const value = stringField(input, 10);
  if (
    !/^\d{4}-\d\d-\d\d$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    throw Error('Choose a valid date.');
  return value;
}

// A workboard may refer to a private, deleted, hidden or unshared task.
// Authorize those references before including even a title or a workload count.
async function scopedItems(ctx: WebContext, rows: UsageProjectWorkItem[]) {
  const linked = (item: UsageProjectWorkItem) =>
    item.sourceType === 'chat_task' || item.sourceType === 'build_session';
  if (!rows.some(linked)) return rows;
  const { getTaskList } = await import('../../store/taskHistory');
  ctx.require();
  const sessionIds = new Set(
    rows.filter((item) => item.sourceType === 'build_session').map((item) => item.sourceId)
  );
  const builds = sessionIds.size ? await import('../../store/buildTaskHistory') : undefined;
  ctx.require();
  const tasks = new Map(
    getTaskList()
      .filter((t) => !t.hiddenFromHistory && !t.parentTaskId && t.privacyMode !== 'incognito' && ctx.visible(t))
      .map((t) => [t.id, t])
  );
  const allowedBuilds = new Set<string>();
  for (const id of sessionIds) {
    if (!id || !builds) continue;
    const session = builds.getBuildTaskSession(id);
    if (!session) {
      if (tasks.get(id)?.buildMode) allowedBuilds.add(id);
    } else if (
      session.id === id &&
      session.runs?.length &&
      session.runs.every((run) => {
        const task = run.taskId && tasks.get(run.taskId);
        return !!task && task.buildMode && task.agentId === session.agentId;
      })
    )
      allowedBuilds.add(id);
  }
  return rows.filter(
    (item) =>
      !linked(item) ||
      (!!item.sourceId &&
        (item.sourceType === 'build_session' ? allowedBuilds.has(item.sourceId) : tasks.has(item.sourceId)))
  );
}

function positive(value: unknown, integer = true) {
  if (value === null) return null;
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value <= 0 ||
    value > Number.MAX_SAFE_INTEGER ||
    (integer && !Number.isSafeInteger(value))
  )
    throw Error('Enter a positive limit.');
  return value;
}

async function board(ctx: WebContext, op: string, input: Record<string, unknown>) {
  ctx.require();
  if (op !== 'work.list') ctx.require('chat', 'history', 'trusted', 'files');
  if (op === 'work.change') {
    ctx.require('edit', 'approve');
    if (input.confirm !== true) throw Error('Confirm this workboard change.');
  }
  if (op === 'work.manage' && input.action === 'archived') {
    return listUsageProjects({ includeArchived: true })
      .filter((p) => p.status === 'archived')
      .map((p) => ({ id: p.id, name: p.name, version: revision(p) }));
  }
  const id = stringField(input.usageProjectId);
  const project = getUsageProject(id);
  if (!project || project.id !== id) throw Error('Choose a workboard.');
  if (op === 'work.change' && input.action === 'restoreBoard') {
    ctx.require('increase');
    if (project.status !== 'archived' || input.version !== revision(project))
      throw Error('Review the archived workboard again.');
    archiveUsageProject(id, false);
    return { id };
  }
  if (project.status !== 'active') throw Error('Choose an active workboard.');
  const all = listUsageProjectWorkItems(id, { includeArchived: true });
  const rows = await scopedItems(ctx, all);
  const columns = listUsageProjectKanbanColumns(id);
  if (op === 'work.list')
    return rows
      .filter((item) => !item.archived)
      .map((item) => ({
        id: item.id,
        title: item.title,
        status: columns.find((c) => c.id === item.statusId)?.name ?? item.statusId,
      }));
  const { getUsagePricingSettings } = await import('../../store/usagePricing');
  const currency = getUsagePricingSettings().currency;
  const windows = listUsageProjectBudgetWindows(id);
  const people = listUsageAssignees({ includeArchived: true });
  const version = revision([project, columns, windows, all, people, currency]);
  ctx.require('chat', 'history', 'trusted', 'files');
  if (op === 'work.manage') {
    const { getUsageProjectAnalytics, getUsageProjectSummary } = await import('../usage-projects');
    ctx.require('chat', 'history', 'trusted', 'files');
    const days = input.days === 7 ? 7 : 30;
    const { summary, daily } = getUsageProjectAnalytics({ projectId: id, days });
    const lifetime = getUsageProjectSummary({ projectId: id }).summary;
    const active = rows.filter((item) => !item.archived && !item.completedAt);
    return {
      version,
      name: project.name,
      currency,
      windows,
      columns,
      totals: {
        tokens: lifetime.totalTokens,
        cost: lifetime.cost,
        partial: !!lifetime.unpricedProviders.length,
      },
      period: {
        days,
        tokens: summary.totalTokens,
        cost: summary.cost,
        partial: !!summary.unpricedProviders.length,
        daily: daily.map(({ date, totalTokens, cost }) => ({ date, tokens: totalTokens, cost })),
      },
      archive: rows.filter((item) => item.archived).map(({ id, title }) => ({ id, title })),
      unassigned: active.filter((item) => !item.assigneeIds.length).length,
      people: people.map(({ id, name, status }) => {
        const mine = active.filter((item) => item.assigneeIds.includes(id));
        return {
          id,
          name,
          status,
          open: mine.length,
          blocked: mine.filter((item) => item.blocked).length,
          urgent: mine.filter((item) => item.priority === 'urgent').length,
        };
      }),
    };
  }
  // Re-read after the asynchronous visibility and pricing lookups. The check
  // and all store mutations below run in the same main-process turn.
  ctx.require('edit', 'approve');
  if (
    version !== input.version ||
    version !==
      revision([
        getUsageProject(id),
        columns,
        windows,
        listUsageProjectWorkItems(id, { includeArchived: true }),
        people,
        currency,
      ])
  )
    throw Error('The board changed. Refresh and review it again.');
  const name = () => stringField(input.name, 120).trim();
  const target = input.id;
  switch (input.action) {
    case 'rename':
      updateUsageProject(id, { name: name() });
      break;
    case 'archiveBoard':
      ctx.require('increase', 'unlimited');
      if (rows.length !== all.length) throw Error('Manage this board on the PC.');
      archiveUsageProject(id, true);
      break;
    case 'restoreItem': {
      const row = rows.find((item) => item.id === target && item.archived);
      if (!row) throw Error('Choose a visible archived item.');
      archiveUsageProjectWorkItem(row.id, false);
      break;
    }
    case 'personAdd':
      createUsageAssignee({ name: name() });
      break;
    case 'personRename':
    case 'personArchive':
    case 'personRestore': {
      const person = people.find((p) => p.id === target);
      if (!person) throw Error('Choose a current assignee.');
      if (input.action === 'personRename') updateUsageAssignee(person.id, { name: name() });
      else archiveUsageAssignee(person.id, input.action === 'personArchive');
      break;
    }
    case 'columnAdd':
      createUsageProjectKanbanColumn({
        usageProjectId: id,
        name: stringField(input.name, 80).trim(),
        order: Math.max(...columns.map((c) => c.order)) + 1,
      });
      break;
    case 'columnEdit':
    case 'columnDelete':
    case 'columnMove': {
      const i = columns.findIndex((c) => c.id === target);
      const column = columns[i];
      if (!column) throw Error('Choose a column on this board.');
      if (input.action === 'columnDelete') {
        if (all.some((item) => item.statusId === column.id))
          throw Error('Move the items out of this column first.');
        if (!columns.some((c) => c.id !== column.id && !c.doneState && !c.archivedState))
          throw Error('Keep an open column.');
        deleteUsageProjectKanbanColumn(column.id);
      } else if (input.action === 'columnMove') {
        const to = input.direction === 'up' ? i - 1 : input.direction === 'down' ? i + 1 : -1;
        if (!columns[to]) throw Error('Choose a valid position.');
        const order = [...columns];
        order.splice(i, 1);
        order.splice(to, 0, column);
        order.forEach((c, n) => {
          if (c.order !== n) updateUsageProjectKanbanColumn(c.id, { order: n });
        });
      } else {
        updateUsageProjectKanbanColumn(column.id, {
          name: stringField(input.name, 80).trim(),
          wipLimit: positive(input.wipLimit),
        });
      }
      break;
    }
    case 'budgetCreate':
    case 'budgetUpdate':
    case 'budgetDelete': {
      ctx.require('increase');
      const current = input.action === 'budgetCreate' ? undefined : windows.find((w) => w.id === target);
      if (input.action !== 'budgetCreate' && !current) throw Error('Choose a budget on this board.');
      if (input.action === 'budgetDelete' && current) {
        ctx.require('unlimited');
        deleteUsageProjectBudgetWindow(current.id);
        break;
      }
      const { mode, enabled } = input;
      if (typeof enabled !== 'boolean' || (mode !== 'block' && mode !== 'warn'))
        throw Error('Choose a budget policy.');
      const tokenLimit = positive(input.tokenLimit),
        moneyLimit = positive(input.moneyLimit, false);
      if (tokenLimit === null && moneyLimit === null) throw Error('Set a token or cost limit.');
      const start = date(input.start),
        end = date(input.end);
      if (!start || (end && end < start)) throw Error('Choose a valid budget period.');
      const startsAt = current?.startsAt.slice(0, 10) === start ? current.startsAt : start + 'T00:00:00.000Z';
      const endsAt = end ? (current?.endsAt?.slice(0, 10) === end ? current.endsAt : end + 'T23:59:59.999Z') : null;
      if (endsAt && Date.parse(endsAt) < Date.parse(startsAt)) throw Error('Check the budget dates.');
      if (
        current &&
        current.enabled &&
        current.mode === 'block' &&
        (mode !== 'block' ||
          !enabled ||
          Date.parse(startsAt) > Date.parse(current.startsAt) ||
          (endsAt && (!current.endsAt || Date.parse(endsAt) < Date.parse(current.endsAt))) ||
          (current.moneyLimit != null && moneyLimit === null) ||
          (current.tokenLimit != null && tokenLimit === null))
      )
        ctx.require('unlimited');
      const values = {
        name: name(),
        startsAt,
        endsAt,
        mode,
        enabled,
        tokenLimit,
        moneyLimit,
        currency,
      } as const;
      if (input.action === 'budgetUpdate' && current) updateUsageProjectBudgetWindow(current.id, values);
      else createUsageProjectBudgetWindow({ projectId: id, ...values });
      break;
    }
    default:
      throw Error('Unknown workboard operation.');
  }
  return { id };
}

export async function workboard(ctx: WebContext, op: string, input: Record<string, unknown>) {
  if (op === 'work.list' || op === 'work.manage' || op === 'work.change') return board(ctx, op, input);
  if (op === 'work.budget') {
    const { getUsageProjectBudgetStatus } = await import('../usage-projects');
    ctx.require();
    const id = input.projectId === undefined ? undefined : stringField(input.projectId);
    const projects = new Set(listUsageProjects().map((p) => p.id));
    if (id && !projects.has(id)) throw Error('Choose an active project.');
    return {
      windows: listUsageProjectBudgetWindows(id).filter((row) => projects.has(row.projectId)),
      statuses: getUsageProjectBudgetStatus(id).filter((row) => projects.has(row.projectId)),
    };
  }
  if (op === 'work.assignees') {
    ctx.require();
    return ctx.grants.includes('trusted')
      ? listUsageAssignees().map(({ id, name, status }) => ({ id, name, status }))
      : [];
  }
  ctx.require('chat', 'history');
  if (op === 'work.create') {
    const { id } = createUsageProject({ name: stringField(input.name, 120) });
    return { id };
  }
  // Existing work items can include material spanning multiple agents and projects.
  // Never send document paths, embedded HTML, drawings or evidence targets.
  ctx.require('trusted', 'files');
  const id = stringField(input.id);
  const item = findUsageProjectWorkItem(id);
  if (
    !item ||
    item.archived ||
    item.usageProjectId !== stringField(input.usageProjectId) ||
    getUsageProject(item.usageProjectId)?.status !== 'active'
  )
    throw Error('This item is no longer available.');
  if (!(await scopedItems(ctx, [item])).length) throw Error('This item is unavailable.');
  const columns = listUsageProjectKanbanColumns(item.usageProjectId);
  ctx.require('chat', 'history', 'trusted', 'files');
  const people = item.assigneeIds ? listUsageAssignees().map(({ id, name }) => ({ id, name })) : [];
  if (op === 'work.read' && input.action !== 'sources') {
    const { title, description, statusId, priority, blocked, blockedReason, dueDate, startDate, notes } = item;
    const lists = itemLists(item);
    const names = new Map(people.map((person) => [person.id, person.name]));
    return {
      title,
      description,
      statusId,
      priority,
      blocked,
      blockedReason,
      dueDate: dueDate?.slice(0, 10) || null,
      startDate: startDate?.slice(0, 10) || null,
      version: revision([item, columns, people]),
      sourceType: item.sourceType,
      people,
      assigneeIds: item.assigneeIds,
      notes: notes.map(({ title, text }) => ({ title, text })),
      checklists: lists.map(({ name, context, items }) => ({
        name,
        context,
        items: items.map(({ text, completed, dueDate, assigneeIds }) => ({
          text,
          completed,
          dueDate,
          assignees: (assigneeIds || []).flatMap((id) => names.get(id) || []),
        })),
      })),
      criteria: item.acceptanceCriteria?.map((row) => row.text),
      canVerify: trustedTools(ctx),
      evidence: item.acceptanceCriteria?.map(({ evidence, reviews, requiredReviewers }) => ({
        kind: evidence?.kind,
        passed: reviews?.filter((r) => r.verdict === 'pass').length ?? 0,
        failed: reviews?.some((r) => r.verdict === 'fail') ?? false,
        required: requiredReviewers ?? 1,
      })),
      columns: columns.map(({ id, name, doneState }) => ({ id, name, doneState })),
    };
  }
  if (op !== 'work.update' && op !== 'work.read') throw Error('Unknown work item action.');
  ctx.require('edit');
  const verify = () => {
    ctx.require('chat', 'history', 'trusted', 'files', 'edit');
    const current = findUsageProjectWorkItem(id);
    if (
      !current ||
      getUsageProject(item.usageProjectId)?.status !== 'active' ||
      revision([
        current,
        columns,
        current.assigneeIds ? listUsageAssignees().map(({ id, name }) => ({ id, name })) : [],
      ]) !== input.version ||
      JSON.stringify(listUsageProjectKanbanColumns(item.usageProjectId)) !== JSON.stringify(columns)
    )
      throw Error('The board changed. Your draft is still here. Copy it before opening the latest version.');
  };
  verify();
  if (op === 'work.read' || input.linkTask !== undefined) {
    ctx.require('approve');
    if (item.sourceType !== 'manual' || item.sourceId || item.completedAt || item.acceptanceCriteria?.length)
      throw Error('Choose an open manual item without acceptance criteria.');
    const { getTaskList } = await import('../../store/taskHistory');
    verify();
    ctx.require('approve');
    // Only link regular chats already charged to this board. Never change
    // a task's budget association or replace an existing source.
    const sources = getTaskList()
      .filter(
        (task) =>
          task.usageProjectId === item.usageProjectId &&
          task.id.length <= 160 &&
          !task.buildMode &&
          !task.hiddenFromHistory &&
          !task.parentTaskId &&
          task.privacyMode !== 'incognito' &&
          ctx.visible(task)
      )
      .slice(0, 100)
      .map((task) => {
        const title = (task.summary || task.prompt || 'Untitled chat').slice(0, 140);
        return {
          id: task.id,
          title,
          createdAt: task.createdAt,
          version: revision([task.id, task.agentId, title, task.createdAt, task.usageProjectId]),
        };
      });
    if (op === 'work.read') return sources;
    if (
      input.confirm !== true ||
      !sources.some((task) => task.id === input.linkTask && task.version === input.sourceVersion)
    )
      throw Error('Choose and confirm a current chat on this board.');
    updateUsageProjectWorkItem(id, { sourceType: 'chat_task', sourceId: stringField(input.linkTask, 160) });
    return { id };
  }
  if (input.checkEvidence === true) {
    if (!trustedTools(ctx) || input.confirm !== true)
      throw Error('Confirm verification from a fully trusted device.');
    if (!item.acceptanceCriteria?.length) throw Error('No acceptance criteria to check.');
    const visible = await scopedItems(ctx, listUsageProjectWorkItems(item.usageProjectId));
    verify();
    if (!visible.some((row) => row.id === id)) throw Error('This item is unavailable.');
    const attached = item.acceptanceCriteria.filter((row) => row.evidence?.kind === 'build-test');
    const sessions = await scopedItems(
      ctx,
      attached.map((row) => ({
        ...item,
        sourceType: 'build_session' as const,
        sourceId: row.evidence?.kind === 'build-test' ? row.evidence.sessionId : undefined,
      }))
    );
    verify();
    if (sessions.length !== attached.length) throw Error('Review these Build results on the PC.');
    await refreshWorkboardEvidence(item.usageProjectId, item.acceptanceCriteria);
    verify();
    const currentItems = listUsageProjectWorkItems(item.usageProjectId);
    const verified = item.acceptanceCriteria.map((criterion) => {
      const evidence = criterion.evidence;
      if (!evidence) return 'Add evidence on the PC.';
      if (
        evidence.kind === 'workboard' &&
        !visible.some(
          (row) =>
            row.id === evidence.itemId &&
            currentItems.some((current) => current.id === row.id && revision(current) === revision(row))
        )
      )
        return 'Review the linked item on the PC.';
      try {
        validateAcceptanceEvidence({ ...item, acceptanceCriteria: [criterion] }, visible, true);
        return 'Verified';
      } catch {
        return 'Review the evidence and approvals on the PC.';
      }
    });
    return { verified };
  }
  if (input.archive === true) {
    ctx.require('approve');
    if (input.confirm !== true) throw Error('Confirm archiving this item.');
    archiveUsageProjectWorkItem(id, true);
    return { id };
  }
  const assigneeIds = input.assigneeIds;
  if (assigneeIds !== undefined) {
    if (
      !Array.isArray(assigneeIds) ||
      assigneeIds.length > 80 ||
      assigneeIds.some(
        (person) =>
          typeof person !== 'string' ||
          (!people.some((p) => p.id === person) && !item.assigneeIds?.includes(person))
      )
    )
      throw Error('Choose current assignees.');
    if (JSON.stringify(assigneeIds) !== JSON.stringify(item.assigneeIds)) {
      ctx.require('approve');
      if (input.confirm !== true) throw Error('Confirm assignment changes.');
    }
  }
  const status = columns.find((c) => c.id === input.statusId);
  const priority = input.priority;
  if (!status || (priority !== 'low' && priority !== 'normal' && priority !== 'high' && priority !== 'urgent'))
    throw Error('Choose a current status and priority.');
  const startDate = date(input.startDate),
    dueDate = date(input.dueDate);
  if (startDate && dueDate && startDate > dueDate) throw Error('The due date must follow the start date.');
  const title = stringField(input.title, 180);
  const description = stringField(input.description ?? '', 5000, true);
  const note = stringField(input.note ?? '', 10000, true).trim();
  if (note && item.notes.length >= 100)
    throw Error('This item already has 100 notes. Remove an old note on the PC first.');
  const lists = checklistUpdate(item, input.progress);
  const blockedReason = stringField(input.blockedReason ?? '', 300, true);
  if (typeof input.blocked !== 'boolean') throw Error('Choose a blocked state.');
  if (status.doneState) {
    ctx.require('approve');
    if (input.confirm !== true) throw Error('Confirm completion after reviewing the acceptance criteria.');
  }
  if (item.acceptanceCriteria?.length) {
    if (!trustedTools(ctx)) throw Error('Verify evidence from a fully trusted device or on the PC.');
    await refreshWorkboardEvidence(item.usageProjectId, item.acceptanceCriteria);
    verify();
  }
  updateUsageProjectWorkItem(id, {
    ...lists,
    ...(Array.isArray(assigneeIds) ? { assigneeIds } : {}),
    title,
    description,
    priority,
    statusId: status.id,
    startDate: item.startDate && item.startDate.slice(0, 10) === startDate ? item.startDate : startDate,
    dueDate: item.dueDate && item.dueDate.slice(0, 10) === dueDate ? item.dueDate : dueDate,
    blocked: input.blocked,
    blockedReason,
    ...(note
      ? { notes: [...item.notes, { id: randomUUID(), text: note, createdAt: new Date().toISOString() }] }
      : {}),
  });
  return { id };
}
