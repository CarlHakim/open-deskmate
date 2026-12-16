import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';

const port = process.env.PERMISSION_API_PORT || '9226';
const url = `http://127.0.0.1:${port}/question`;
const server = new Server({ name: 'ask-user-question', version: '1.0.0' }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{
  name: 'ask',
  description: 'Ask the user to choose a direction when a material decision is needed. Waits for their selection or custom reply, then returns it to this task. Ask one question at a time. If skipped or timed out, continue only where their input is unnecessary. Use the usual permission tools for required approvals.',
  inputSchema: {
    type: 'object',
    properties: {
      question: { type: 'string', minLength: 1, maxLength: 500 },
      options: { type: 'array', minItems: 2, maxItems: 4, items: {
        type: 'object',
        properties: {
          label: { type: 'string', minLength: 1, maxLength: 80 },
          description: { type: 'string', maxLength: 240 },
        },
        required: ['label'],
        additionalProperties: false,
      } },
      multiSelect: { type: 'boolean', description: 'Use only when multiple answers are valid together.' },
    },
    required: ['question', 'options'],
    additionalProperties: false,
  },
}] }));

const toolError = (text: string): CallToolResult => ({ content: [{ type: 'text', text }], isError: true });
server.setRequestHandler(CallToolRequestSchema, async (request, context): Promise<CallToolResult> => {
  if (request.params.name !== 'ask') return toolError('Unknown question tool.');
  const token = process.env.OPENDESKMATE_TOOL_SCOPE;
  if (!token) return toolError('Questions are available from an active desktop task.');

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(request.params.arguments),
      signal: AbortSignal.any([context.signal, AbortSignal.timeout(330_000)]),
    });
    const result = await response.json();
    if (!response.ok) return toolError(result.error || 'Could not open the question.');
    return { content: [{ type: 'text', text: JSON.stringify(result) }] };
  } catch {
    return toolError('The desktop question request was interrupted or unavailable.');
  }
});

server.connect(new StdioServerTransport()).catch(error => {
  console.error('Could not start the desktop question tool:', error);
  process.exitCode = 1;
});
