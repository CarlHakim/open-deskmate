import { toolDescription } from './tool-wording.js';

type Fields = Record<string, unknown>;
type Bridge = (path: string, init: RequestInit) => Promise<Response>;
const account = {
  connector: { type: 'string', minLength: 1 },
  connectorInstanceId: {
    type: 'string',
    description: 'Use the exact instance from messaging_list_accounts.',
  },
  accountId: { type: 'string' },
};
const destination = {
  recipient: {
    type: 'string',
    description:
      'Exact saved contact name instead of targetId. Omit only for a configured default or a targetless operation.',
  },
  targetId: { type: 'string', description: 'Exact service ID. Supply targetKind as well.' },
  targetKind: { type: 'string', enum: ['dm', 'group', 'channel', 'room', 'chat', 'space'] },
  proactive: {
    type: 'boolean',
    description: 'Set true for unsolicited notifications. Never send routine status pings.',
  },
};
function tool(name: string, properties: Fields, required: string[], description?: string) {
  return {
    name,
    description:
      description ??
      toolDescription(name, process.env.OPENDESKMATE_TOOL_WORDING === 'examples' ? 'examples' : 'standard')!,
    inputSchema: { type: 'object' as const, properties, required, additionalProperties: false },
  };
}
export const legacyMessagingTool = tool(
  'connector_send_message',
  { ...account, ...destination, text: { type: 'string', minLength: 1 } },
  ['connector', 'text'],
  'Send requested text to an exact messaging account and recipient or configured default. Check the returned receipt before reporting success.',
);
export const messagingTools = [
  legacyMessagingTool,
  tool('messaging_list_accounts', {}, []),
  tool('messaging_discover', { ...account, action: { type: 'string' } }, ['connector']),
  tool(
    'messaging_execute',
    {
      ...account,
      ...destination,
      action: { type: 'string' },
      args: { type: 'object', description: 'Only fields from the selected action schema.' },
    },
    ['connector', 'action'],
  ),
];

const routes: Record<string, string> = {
  connector_send_message: '/connectors/send-message',
  messaging_list_accounts: '/messaging/list',
  messaging_discover: '/messaging/discover',
  messaging_execute: '/messaging/execute',
};
function verified(name: string, input: Fields, result: Fields) {
  if (result.ok !== true) return false;
  if (name === 'messaging_list_accounts')
    return (
      Array.isArray(result.connectors) &&
      result.connectors.every((c) => c?.connector && c.connectorInstanceId)
    );
  if (
    !result.connectorInstanceId ||
    result.connector !== String(input.connector).trim().toLowerCase() ||
    (input.connectorInstanceId !== undefined && result.connectorInstanceId !== input.connectorInstanceId) ||
    (input.accountId !== undefined && result.accountId !== input.accountId)
  )
    return false;
  const action =
    name === 'connector_send_message'
      ? 'send'
      : String(input.action ?? '')
          .trim()
          .toLowerCase();
  if (name === 'messaging_discover')
    return (
      Array.isArray(result.actions) &&
      result.actions.length > 0 &&
      result.actions.every((a) => a?.action && (!action || a.action === action))
    );
  const kind = ['room', 'space', 'chat'].includes(String(input.targetKind)) ? 'channel' : input.targetKind;
  if (
    !result.detail ||
    result.action !== action ||
    (input.targetId !== undefined && result.targetId !== input.targetId) ||
    (kind !== undefined && result.targetKind !== kind)
  )
    return false;
  if (action === 'schedule')
    return !!(result.deliveryId && result.targetId && result.deliveryStatus === 'pending');
  if (action === 'get_delivery_status' || action === 'cancel_schedule')
    return (
      !!result.deliveryId &&
      !!result.deliveryStatus &&
      (action !== 'cancel_schedule' || result.deliveryStatus === 'cancelled') &&
      result.deliveryId === (input.args as Fields)?.deliveryId
    );
  if (!/^(?:list|get|search|download)_[a-z_]+$/.test(action))
    return !!(result.deliveryId && result.deliveryStatus === 'sent' && result.targetId);
  return true;
}
export async function callMessaging(name: string, input: Fields, request: Bridge) {
  const reply = (value: Fields, failed = false) => ({
    ...(failed ? { isError: true as const } : {}),
    content: [{ type: 'text' as const, text: JSON.stringify(value) }],
  });
  try {
    if (!Object.hasOwn(routes, name)) throw Error();
    const response = await request(routes[name], {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
      redirect: 'error',
      signal: AbortSignal.timeout(125000),
    });
    const result = (await response.json()) as Fields;
    if (!response.ok || result?.ok === false)
      return reply(
        {
          ok: false,
          error: result?.error || 'messaging_failed',
          detail: result?.detail,
          recovery: result?.recovery,
        },
        true,
      );
    if (!verified(name, input, result)) throw Error();
    if (name === 'messaging_discover' && !input.action && Array.isArray(result.actions)) {
      result.actions = result.actions.map(
        ({ action, description, risk, targetRequired, requiresApproval }) => ({
          action,
          description,
          risk,
          targetRequired,
          requiresApproval,
        }),
      );
    }
    return reply(result);
  } catch {
    return reply(
      {
        ok: false,
        error: 'unverified_messaging_result',
        detail:
          'Could not verify the messaging result. Check the account and destination before retrying. Do not repeat an uncertain change.',
      },
      true,
    );
  }
}
