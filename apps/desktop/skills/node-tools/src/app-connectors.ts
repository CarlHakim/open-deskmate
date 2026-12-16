import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

const selector = {
  connector: { type: 'string', minLength: 1, maxLength: 64, description: 'Connector ID from app_connector_list.' },
  connectorInstanceId: {
    type: 'string',
    minLength: 1,
    maxLength: 64,
    description: 'Exact instance. Required for manual binding.',
  },
  accountId: { type: 'string', minLength: 1, maxLength: 128, description: 'Optional account match.' },
  action: { type: 'string', minLength: 1, maxLength: 96, description: 'Action name for this connector.' },
};

// Shared tool-catalog supplies the same descriptions used by the controlled wording trial.
export const appConnectorTools = [
  {
    name: 'app_connector_list',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  },
  {
    name: 'app_connector_discover',
    inputSchema: { type: 'object', additionalProperties: false, properties: selector, required: ['connector'] },
  },
  {
    name: 'app_connector_execute',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ...selector,
        args: { type: 'object', description: 'Arguments following the discovered inputSchema.' },
      },
      required: ['connector', 'action'],
    },
  },
];

type Action = {
  action: string;
  description: string;
  risk: string;
  requiresApproval?: boolean;
  inputSchema: {
    required?: string[];
    properties?: Record<string, unknown>;
    anyOf?: { required: string[] }[];
  };
};

function summary(spec: Action) {
  const { action, description, risk, requiresApproval, inputSchema } = spec;
  return {
    action,
    description,
    risk,
    requiresApproval,
    required: inputSchema.required ?? [],
    alternatives: inputSchema.anyOf?.map((group) => group.required),
    optional: Object.keys(inputSchema.properties ?? {}).filter((field) => !inputSchema.required?.includes(field)),
  };
}

function output(value: unknown, isError = false): CallToolResult {
  return { ...(isError ? { isError: true } : {}), content: [{ type: 'text', text: JSON.stringify(value) }] };
}

export async function callAppConnector(
  name: string,
  input: Record<string, unknown>,
  fetchApi: (path: string, init: RequestInit) => Promise<Response>,
): Promise<CallToolResult> {
  const executing = name === 'app_connector_execute';
  const listing = name === 'app_connector_list';
  const route = executing ? 'execute' : listing ? 'list' : 'discover';
  // Match the bridge's normalization before comparing the receipt. Case or surrounding
  // whitespace must never turn a completed send into an apparently failed operation.
  const connector = typeof input.connector === 'string' ? input.connector.trim().toLowerCase() : undefined;
  const action = typeof input.action === 'string' ? input.action.trim().toLowerCase() : undefined;
  const instance = typeof input.connectorInstanceId === 'string' ? input.connectorInstanceId.trim() : undefined;
  const fallback = executing
    ? 'Check whether the operation already took effect. Never repeat uncertain changes or use a different tool to bypass a denial.'
    : 'Review agent access and connection status in App Connector Extensions.';
  try {
    const response = await fetchApi('/app-connectors/' + route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const data = await response.json();
    if (!response.ok || data?.ok === false || data?.error) {
      return output(
        {
          error: data?.error || 'connector_failed',
          detail: data?.detail || 'Request failed (' + response.status + ').',
          recovery: data?.recovery || fallback,
        },
        true,
      );
    }
    if (listing && Array.isArray(data?.connectors)) return output(data.connectors);
    if (
      !listing &&
      !executing &&
      Array.isArray(data?.actions) &&
      (!instance || instance === data.connectorInstanceId) &&
      (!action || (data.actions.length === 1 && data.actions[0].action === action))
    ) {
      // Return full JSON Schema only for an explicitly selected action.
      return output({
        connector: data.connector ?? connector,
        connectorInstanceId: data.connectorInstanceId,
        access: data.access,
        actions: action ? data.actions : data.actions.map(summary),
      });
    }
    if (
      executing &&
      data?.ok === true &&
      data.connector === connector &&
      data.action === action &&
      data.connectorInstanceId &&
      (!instance || instance === data.connectorInstanceId)
    ) {
      return output({
        connector: data.connector,
        connectorInstanceId: data.connectorInstanceId,
        action: data.action,
        retried: data.retried,
        detail: data.detail,
        data: data.data ?? null,
      });
    }
    return output(
      { error: 'invalid_connector_result', detail: 'The connector returned no matching receipt.', recovery: fallback },
      true,
    );
  } catch {
    return output(
      { error: 'connector_unavailable', detail: 'No valid response from the connector bridge.', recovery: fallback },
      true,
    );
  }
}
