#!/usr/bin/env node
/**
 * Build Runtime Tools MCP Server
 *
 * Exposes Build mode runtime inspection tools to the active OpenCode task.
 */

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
const DUPLICATE_TOOL_CALL_LIMIT = 3;

type JsonObject = Record<string, unknown>;

let lastToolSignature: string | null = null;
let consecutiveDuplicateToolCalls = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorResult(message: string): CallToolResult {
  return {
    content: [{ type: 'text', text: `Error: ${message}` }],
    isError: true,
  };
}

function normalizeSignatureValue(value: unknown, depth = 0): unknown {
  if (value == null) return value;
  if (typeof value === 'string') return value.trim().replace(/\s+/g, ' ').slice(0, 2000);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => normalizeSignatureValue(item, depth + 1));
  if (typeof value === 'object') {
    if (depth >= 8) return '[object]';
    const source = value as JsonObject;
    const normalized: JsonObject = {};
    for (const key of Object.keys(source).sort().slice(0, 80)) {
      normalized[key] = normalizeSignatureValue(source[key], depth + 1);
    }
    return normalized;
  }
  return String(value);
}

function buildToolSignature(tool: string, args: JsonObject): string {
  try {
    return `${tool}:${JSON.stringify(normalizeSignatureValue(args))}`.slice(0, 4000);
  } catch {
    return `${tool}:${String(args)}`.slice(0, 4000);
  }
}

function duplicateToolCallResult(tool: string): CallToolResult {
  const text = [
    `The exact same ${tool} call has already been run multiple times with the same arguments.`,
    'Do not call it again. Use the previous result already in the conversation and produce the next useful answer or choose a different, more specific tool call.',
  ].join(' ');
  return {
    content: [{ type: 'text', text }],
  };
}

async function callBuildRuntimeApi(tool: string, args: JsonObject = {}): Promise<CallToolResult> {
  if (!BUILD_MODE_ENABLED || !AGENT_ID) {
    return errorResult('Build runtime tools are only available inside an active Build mode AI task.');
  }

  const payload = {
    ...args,
    agentId: AGENT_ID,
    workspaceRelativePath: WORKSPACE_RELATIVE_PATH,
  };

  const signature = buildToolSignature(tool, payload);
  if (signature === lastToolSignature) {
    consecutiveDuplicateToolCalls += 1;
  } else {
    lastToolSignature = signature;
    consecutiveDuplicateToolCalls = 1;
  }
  if (consecutiveDuplicateToolCalls >= DUPLICATE_TOOL_CALL_LIMIT) {
    return duplicateToolCallResult(tool);
  }

  let lastError: unknown = null;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      const response = await fetch(`${API_URL}/${tool}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || result?.ok === false) {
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
      await sleep(150 + attempt * 100);
    }
  }

  return errorResult(lastError instanceof Error ? lastError.message : 'Build runtime API is unavailable.');
}

const server = new Server(
  { name: 'build-runtime-tools', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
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
      description:
        'Read runtime logs after startup or preview errors.',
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
      description:
        'Read terminal sessions and recent active terminal output.',
      inputSchema: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: 'Recent terminal entries to include.' },
        },
      },
    },
    {
      name: 'capture_preview_screenshot',
      description:
        'Capture the visible preview. Returns PNG path and dimensions.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'capture_full_page_preview',
      description:
        'Capture the full preview. Returns PNG path, dimensions and clipping status.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'get_page_snapshot',
      description:
        'Inspect preview title, URL, visible controls, labels, selectors and console errors.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'run_ui_interaction_test',
      description:
        'Smoke test the preview. Returns screenshots before and after, matches, ambiguous candidates and console errors.',
      inputSchema: {
        type: 'object',
        properties: {
          actions: {
            type: 'array',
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
      description:
        'Run selected Build checks. Set detailed for raw output and timings.',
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
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const args = (request.params.arguments || {}) as JsonObject;
  switch (request.params.name) {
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
