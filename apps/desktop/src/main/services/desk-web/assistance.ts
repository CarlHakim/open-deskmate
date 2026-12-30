import Cron from 'croner';
import { listAgents } from '../../store/agents';
import { getWebhookBindMode } from '../../store/appSettings';
import { listSchedules } from '../../store/schedules';
import { createLocalDraft } from '../automation-draft';
import { trustedTools } from './tasks-policy';
import { stringField, type WebContext } from './context';

// Use the desktop parser only after isolating the cadence and time. A number
// in the task (for example "show the top 3") must not become the run time.
function parseDraft(text: string, agentId: string, timezone: string) {
  const pattern =
    /\b(?:every\s+(\d{1,2})\s+(minutes?|hours?)|(?:(?:every|each|on)\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?|(?:every|each)\s+(?:day|weekday|workday|weekend|hour)|daily|weekdays|workdays|weekends|hourly)\b/gi;
  const matches = [...text.matchAll(pattern)];
  if (matches.length !== 1 || /\b(?:today|tomorrow|once|next week|until|only on)\b/i.test(text))
    throw Error(
      'Specify one recurring time, such as every weekday at 9 am. Use the schedule form for other patterns.'
    );
  const [cadence, count, unit, day] = matches[0];
  const rest = text.replace(cadence, ' ');
  const intervals = !!unit || /hour/i.test(cadence);
  const clocks = [
    ...rest.matchAll(
      /\b(?:(?:at\s+)(\d{1,2})(?::(\d{2}))?\s*(am|pm)?|(\d{1,2})(?::(\d{2}))?\s*(am|pm)|(\d{1,2}):(\d{2}))\b/gi
    ),
  ];
  if (clocks.length > 1 || (intervals && clocks.length))
    throw Error('Choose one time or one interval. Use the schedule form for more complex timings.');
  const warnings: string[] = [];
  let timing: string;
  if (intervals) {
    const n = Number(count || 1);
    const minutes = /^minute/i.test(unit || '');
    if (n < 1 || (minutes ? 60 : 24) % n !== 0 || n >= (minutes ? 60 : 24))
      throw Error('Choose an interval that divides evenly into an hour or day.');
    timing = 'every ' + n + (minutes ? ' minutes' : ' hours');
  } else {
    const clock = clocks[0];
    const hour = Number(clock?.[1] || clock?.[4] || clock?.[7] || '9');
    const minute = Number(clock?.[2] || clock?.[5] || clock?.[8] || '0');
    const part = clock?.[3] || clock?.[6] || '';
    if (minute > 59 || hour > 23 || (part && (hour < 1 || hour > 12))) throw Error('Choose a valid time.');
    if (!clock) warnings.push('No time found. Review the proposed 09:00 start.');
    const repeat = day ? 'weekly ' + day : /weekday|workday/i.test(cadence) ? 'weekdays' : 'daily';
    timing = repeat + ' at ' + hour + ':' + String(minute).padStart(2, '0') + part;
  }
  const prompt = (clocks[0] ? rest.replace(clocks[0][0], ' ') : rest)
    .replace(/^[\s,.:;\-]+|[\s,:\-]+$/g, '')
    .replace(/\s+/g, ' ');
  if (!prompt) throw Error('Describe the work to do at this time.');
  const local = createLocalDraft({ text: timing, agentId, timezone });
  const cron = /weekend/i.test(cadence) ? local.schedule.cron.replace(/\*$/, '0,6') : local.schedule.cron;
  const check = new Cron(cron, { paused: true, timezone });
  try {
    const next = check.nextRun()?.toISOString();
    if (!next) throw Error('Choose a future schedule.');
    return {
      schedule: { name: prompt.slice(0, 80), prompt, cron, timezone, agentId, enabled: false },
      warnings,
      next,
    };
  } finally {
    check.stop();
  }
}

// This endpoint cannot save, enable or execute a schedule. Dates and
// lifecycle states are safe to display. No prompt, run logs, credentials,
// callback URLs, process identifiers or gateway hostnames belong in diagnostics.
export function assistance(ctx: WebContext, input: Record<string, unknown>) {
  ctx.require('chat', 'increase');
  if (!trustedTools(ctx)) throw Error('Manage automations from a fully trusted device.');
  if (input.action === 'info') {
    return {
      binding: getWebhookBindMode(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      schedules: listSchedules().map((row) => ({
        id: row.id,
        enabled: row.enabled,
        next: row.enabled ? row.nextRunAt : undefined,
        last: row.lastRunAt,
        status: row.runs?.[0]?.status,
      })),
    };
  }
  if (input.action !== 'draft') throw Error('Choose a supported automation action.');
  const agentId = stringField(input.agentId, 128);
  if (!listAgents().some((agent) => agent.id === agentId)) throw Error('Choose an active agent.');
  const timezone = stringField(input.timezone, 80);
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
  } catch {
    throw Error('Choose a valid time zone.');
  }
  return parseDraft(stringField(input.text, 2000).trim(), agentId, timezone);
}
