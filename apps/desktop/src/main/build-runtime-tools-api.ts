/**
 * Build Runtime Tools API
 *
 * Local HTTP bridge used by the Build runtime MCP server. This keeps Electron
 * and Build mode internals in the main process while exposing a small tool
 * surface to OpenCode through stdio MCP.
 */

import http from 'http';
import { resolveToolScope } from './runtime/task-tool-scope';
import type { BuildQualityCheckKind } from '@accomplish/shared';
import {
  captureBuildPreviewFullPageFromTool,
  captureBuildPreviewScreenshotFromTool,
  getBuildGitSummaryFromTool,
  getBuildPageSnapshotFromTool,
  getBuildRuntimeLogsFromTool,
  getBuildRuntimeToolStatus,
  getBuildTerminalSnapshotFromTool,
  restartBuildRuntimeFromTool,
  runBuildQualityChecksFromTool,
  runBuildUiInteractionTestFromTool,
  startBuildRuntimeFromTool,
} from './services/build-mode/runtime-tools';

export const BUILD_RUNTIME_TOOLS_API_PORT = 9231;

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

function normalizeToolName(pathname: string | undefined): string | null {
  const prefix = '/build-runtime/';
  if (!pathname?.startsWith(prefix)) return null;
  return pathname.slice(prefix.length).trim().toLowerCase();
}

function normalizeCheckKinds(value: unknown): BuildQualityCheckKind[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const allowed = new Set<BuildQualityCheckKind>(['typecheck', 'lint', 'test', 'build', 'runtime-health', 'preview']);
  const kinds = value.filter((item): item is BuildQualityCheckKind => allowed.has(item as BuildQualityCheckKind));
  return kinds.length > 0 ? Array.from(new Set(kinds)) : undefined;
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 128_000) {
      throw new Error('Request body is too large.');
    }
  }
  if (!body.trim()) return {};
  const parsed = JSON.parse(body) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  return parsed as Record<string, unknown>;
}

export function startBuildRuntimeToolsApiServer(): http.Server {
  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.writeHead(200);
      res.end();
      return;
    }

    const toolName = normalizeToolName(req.url);
    if (req.method !== 'POST' || !toolName) {
      sendJson(res, 404, { ok: false, error: 'Not found' });
      return;
    }

    let data: Record<string, unknown>;
    try {
      data = await readJsonBody(req);
    } catch (error) {
      sendJson(res, 400, {
        ok: false,
        error: 'Invalid request body',
        detail: error instanceof Error ? error.message : String(error),
      });
      return;
    }

    const scope = resolveToolScope(req.headers);
    if (!scope?.build) {
      sendJson(res, 403, { ok: false, error: 'Active Build tool session required.' });
      return;
    }
    const agentId = scope.agentId;
    const workspaceRelativePath = scope.workspace;

    try {
      switch (toolName) {
        case 'get_runtime_status':
          sendJson(res, 200, await getBuildRuntimeToolStatus(agentId, workspaceRelativePath));
          return;
        case 'start_runtime':
          sendJson(res, 200, await startBuildRuntimeFromTool(agentId, workspaceRelativePath, data.forceRestart === true));
          return;
        case 'restart_runtime':
          sendJson(res, 200, await restartBuildRuntimeFromTool(agentId));
          return;
        case 'get_runtime_logs':
          sendJson(res, 200, await getBuildRuntimeLogsFromTool(
            agentId,
            typeof data.cursor === 'number' ? data.cursor : 0,
            typeof data.limit === 'number' ? data.limit : 300
          ));
          return;
        case 'get_terminal_snapshot':
          sendJson(res, 200, await getBuildTerminalSnapshotFromTool(
            agentId,
            typeof data.limit === 'number' ? data.limit : 200
          ));
          return;
        case 'capture_preview_screenshot':
          sendJson(res, 200, await captureBuildPreviewScreenshotFromTool(agentId, workspaceRelativePath));
          return;
        case 'capture_full_page_preview':
          sendJson(res, 200, await captureBuildPreviewFullPageFromTool(agentId, workspaceRelativePath));
          return;
        case 'get_page_snapshot':
          sendJson(res, 200, await getBuildPageSnapshotFromTool(agentId, workspaceRelativePath));
          return;
        case 'run_ui_interaction_test':
          sendJson(res, 200, await runBuildUiInteractionTestFromTool(agentId, workspaceRelativePath, data.actions));
          return;
        case 'run_quality_checks':
          sendJson(res, 200, await runBuildQualityChecksFromTool(agentId, workspaceRelativePath, normalizeCheckKinds(data.kinds), data.detailed === true));
          return;
        case 'get_git_summary':
          sendJson(res, 200, await getBuildGitSummaryFromTool(agentId, workspaceRelativePath, data.detailed === true));
          return;
        default:
          sendJson(res, 404, { ok: false, error: `Unknown Build runtime tool: ${toolName}` });
      }
    } catch (error) {
      sendJson(res, 500, {
        ok: false,
        error: error instanceof Error ? error.message : 'Build runtime tool failed.',
      });
    }
  });

  server.listen(BUILD_RUNTIME_TOOLS_API_PORT, '127.0.0.1', () => {
    console.log(`[Build Runtime Tools API] Server listening on port ${BUILD_RUNTIME_TOOLS_API_PORT}`);
  });

  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      console.warn(`[Build Runtime Tools API] Port ${BUILD_RUNTIME_TOOLS_API_PORT} already in use, skipping server start`);
    } else {
      console.error('[Build Runtime Tools API] Server error:', error);
    }
  });

  return server;
}
