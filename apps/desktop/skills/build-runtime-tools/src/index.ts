#!/usr/bin/env node
/**
 * Build Runtime Tools MCP Server
 *
 * Exposes Build mode runtime inspection tools to the active OpenCode task.
 */

import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { createToolCatalog, invalidToolInput } from '../../shared/tool-catalog.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
} from '@modelcontextprotocol/sdk/types.js';

const API_PORT = process.env.BUILD_RUNTIME_TOOLS_API_PORT || '9231';
const API_URL = `http://127.0.0.1:${API_PORT}/build-runtime`;
const AGENT_ID = (process.env.ACCOMPLISH_AGENT_ID || '').trim().toLowerCase();
const WORKSPACE_RELATIVE_PATH = (process.env.ACCOMPLISH_BUILD_WORKSPACE_RELATIVE || '.').trim() || '.';
const BUILD_MODE_ENABLED = process.env.ACCOMPLISH_BUILD_MODE === '1';
type JsonObject = Record<string, unknown>;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorResult(message: string): CallToolResult {
  return {
    content: [{ type: 'text', text: `Error: ${message}` }],
    isError: true,
  };
}

function rejectedInteraction(error: string): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify({ ok: false, error, steps: [], interactionEffects: 'none' }) }] };
}

async function callBuildRuntimeApi(tool: string, args: JsonObject = {}): Promise<CallToolResult> {
  if (!BUILD_MODE_ENABLED || !AGENT_ID) {
    const message = 'Build runtime tools are only available inside an active Build mode AI task.';
    return tool === 'run_ui_interaction_test' ? rejectedInteraction(message) : errorResult(message);
  }

  const payload = {
    ...args,
    agentId: AGENT_ID,
    workspaceRelativePath: WORKSPACE_RELATIVE_PATH,
  };

  let lastError: unknown = null;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      const response = await fetch(`${API_URL}/${tool}`, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + (process.env.OPENDESKMATE_TOOL_SCOPE ?? '') },
        body: JSON.stringify(payload),
      });
      const result = await response.json().catch(() => null);
      // The host can attest which preview inputs were dispatched. Keep that evidence
      // in the native tool transcript; a transport error cannot make the same claim.
      const interactionReceipt = tool === 'run_ui_interaction_test' && Array.isArray(result?.steps)
        && ['none', 'dispatched', 'unknown'].includes(result.interactionEffects);
      if (!response.ok || !result || (result.ok === false && !interactionReceipt)) {
        return errorResult(result?.detail || result?.error || `Build runtime API returned ${response.status}.`);
      }
      return {
        content: [{
          type: 'text',
          text: JSON.stringify(result),
        }],
      };
    } catch (error) {
      lastError = error;
      // A lost response to an interaction or restart can mean the effect already happened.
      const cause = error instanceof Error ? error.cause : undefined;
      const refused = cause && typeof cause === 'object' && 'code' in cause && cause.code === 'ECONNREFUSED';
      if (!refused || attempt === 5) break;
      await sleep(150 + attempt * 100);
    }
  }

  return errorResult(lastError instanceof Error ? lastError.message : 'Build runtime API is unavailable.');
}

const server = new Server(
  { name: 'build-runtime-tools', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

const validator = new AjvJsonSchemaValidator();
const catalog = createToolCatalog([
    {
      name: 'get_prior_result',
      description: 'Read an exact page of a stored file read, web fetch or Build runtime result from this session. Use the reference on the shortened result or in originalResult.',
      inputSchema: { type: 'object', properties: {
        reference: { type: 'string', maxLength: 325 },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 8000 },
      }, required: ['reference'] },
    },
    {
      name: 'get_runtime_status',
      description:
        'Check workspace, preview URL, runtime health and next action before smoke testing.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'start_runtime',
      description:
        'Start the workspace preset if stopped before browser or screenshot tests.',
      inputSchema: {
        type: 'object',
        properties: {
          forceRestart: { type: 'boolean', description: 'Only for a clean restart.' },
        },
      },
    },
    {
      name: 'restart_runtime',
      description:
        'Restart after fixes or a stale preview.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'get_runtime_logs',
      inputSchema: {
        type: 'object',
        properties: {
          cursor: { type: 'number', description: 'Previous nextCursor.' },
          limit: { type: 'number', description: 'Max rows.' },
        },
      },
    },
    {
      name: 'get_terminal_snapshot',
      inputSchema: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: 'Recent terminal entries to include.' },
        },
      },
    },
    {
      name: 'capture_preview_screenshot',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'capture_full_page_preview',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'get_page_snapshot',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'run_ui_interaction_test',
      description:
        'Test the preview. Stops at the first failed step. Inspect steps and interactionEffects before trying again. Each test opens a fresh preview window.',
      inputSchema: {
        type: 'object',
        properties: {
          actions: {
            type: 'array',
            minItems: 1,
            maxItems: 20,
            description: 'Use get_page_snapshot first. Match short labels by role and exact text. Resolve ambiguity with selector or nth.',
            items: {
              type: 'object',
              properties: {
                type: { type: 'string', enum: ['click', 'type', 'press_key', 'expect_text', 'wait'] },
                selector: { type: 'string' },
                text: { type: 'string' },
                label: { type: 'string' },
                role: { type: 'string' },
                exact: { type: 'boolean', description: 'Defaults to true for short labels.' },
                nth: { type: 'number', description: 'Zero-based match index.' },
                value: { type: 'string' },
                key: { type: 'string', description: 'E.g. Enter or ArrowLeft.' },
                modifiers: {
                  type: 'array',
                  items: { type: 'string', enum: ['Control', 'Ctrl', 'Meta', 'Command', 'Cmd', 'Shift', 'Alt'] },
                },
                ms: { type: 'number' },
              },
              required: ['type'],
            },
          },
        },
        required: ['actions'],
      },
    },
    {
      name: 'run_quality_checks',
      inputSchema: {
        type: 'object',
        properties: {
          detailed: { type: 'boolean' },
          kinds: {
            type: 'array',
            items: { type: 'string', enum: ['typecheck', 'lint', 'test', 'build', 'runtime-health', 'preview'] },
          },
        },
      },
    },
    {
      name: 'get_git_summary',
      description:
        'Inspect branch, local sync and files in git status --short format. Set detailed for per-file line counts and metadata.',
      inputSchema: { type: 'object', properties: { detailed: { type: 'boolean' } } },
    },
], schema => validator.getValidator(schema), true);
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: catalog.tools }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const invalid = catalog.validate(request.params.name, request.params.arguments ?? {});
  if (invalid) return request.params.name === 'run_ui_interaction_test' ? rejectedInteraction(invalid) : invalidToolInput(invalid);
  const args = (request.params.arguments || {}) as JsonObject;
  switch (request.params.name) {
    case 'get_prior_result':
      // The OpenCode after-hook owns the session and resolves this reference against its original tool record.
      return { content: [{ type: 'text', text: JSON.stringify({ status: 'unavailable', reason: 'Original session record unavailable.' }) }] };
    case 'get_runtime_status':
    case 'start_runtime':
    case 'restart_runtime':
    case 'get_runtime_logs':
    case 'get_terminal_snapshot':
    case 'capture_preview_screenshot':
    case 'capture_full_page_preview':
    case 'get_page_snapshot':
    case 'run_ui_interaction_test':
    case 'run_quality_checks':
    case 'get_git_summary':
      return callBuildRuntimeApi(request.params.name, args);
    default:
      return errorResult(`Unknown Build runtime tool: ${request.params.name}`);
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('Build Runtime Tools MCP Server started');
}

main().catch((error) => {
  console.error('Failed to start Build Runtime Tools MCP server:', error);
  process.exit(1);
});
