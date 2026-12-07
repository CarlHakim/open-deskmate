import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app } from 'electron';
import type { HarnessLabCommand, HarnessLabScope } from '@accomplish/shared';
import { resolveSelectedModelForAgent } from '../services/agent-context';
import { resolveAgentWorkspaceRoot, resolvePathInWorkspace } from '../services/build-mode/file-service';
import { harnessLabCommand } from '../services/harness-lab/lab';
import { getOllamaConfig } from '../store/appSettings';
import { getModelProvider } from '../services/model-providers';
import { handle } from './register-handler';
import { sanitizeString } from './sanitizers';

export function registerHarnessLabHandlers() {
  handle('harness-lab:command', (event, input: HarnessLabScope, command: HarnessLabCommand) => {
    const frame = event.senderFrame;
    if (!frame || frame !== event.sender.mainFrame) throw new Error('Open the lab in the desktop app.');
    const page = new URL(frame.url);
    const packaged = page.protocol === 'file:' && path.relative(path.join(app.getAppPath(), 'dist', 'index.html'), fileURLToPath(page)) === '';
    const dev = !app.isPackaged && process.env.VITE_DEV_SERVER_URL && page.origin === new URL(process.env.VITE_DEV_SERVER_URL).origin;
    if (!packaged && !dev) throw new Error('Only the desktop renderer may control experiments.');
    const agentId = sanitizeString(input?.agentId, 'agentId', 64);
    const relative = sanitizeString(input?.relativePath, 'relativePath', 400);
    const root = realpathSync(resolveAgentWorkspaceRoot(agentId));
    const workspace = realpathSync(resolvePathInWorkspace(agentId, relative));
    const rel = path.relative(root, workspace);
    if (path.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + path.sep) || !statSync(workspace).isDirectory()) {
      throw new Error('Choose a project folder inside the Build workspace.');
    }
    if (!command || typeof command !== 'object') throw new Error('Invalid experiment command.');
    const model = resolveSelectedModelForAgent(agentId);
    const url = model?.provider === 'ollama' ? getOllamaConfig()?.baseUrl : model && getModelProvider(model.provider)?.baseUrl;
    return harnessLabCommand(workspace, agentId, model, url || undefined, command);
  });
}
