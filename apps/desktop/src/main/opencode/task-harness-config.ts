import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { WorkspaceHarnessBundle } from '../services/harness-lab/workspace-versions';
import { pathToFileURL } from 'node:url';
import bridge from './v2-bridge.ts?raw';
import webTools from './web-tools.ts?raw';
import projectPath from '../services/desk-web/project-path.ts?raw';
import toolOutcome from './tool-outcome.ts?raw';
import requestGuards from './request-guards.ts?raw';
import buildActionRecovery from './build-action-recovery.ts?raw';
import buildCheckCommand from './build-check-command.ts?raw';
import buildRepeatGuard from './build-repeat-guard.ts?raw';
import evidencePlacement from './evidence-placement.ts?raw';
import approvedSourceFiles from './approved-source-files.ts?raw';
import editBoundarySource from './edit-boundary.ts?raw';
import checkpointPlugin from './checkpoint-plugin.ts?raw';
import buildBudgetTransport from './build-budget-transport.ts?raw';

export const taskPluginDigest = createHash('sha256').update(JSON.stringify([
  bridge, webTools, projectPath, toolOutcome, requestGuards, buildActionRecovery, buildCheckCommand, buildRepeatGuard, evidencePlacement, approvedSourceFiles, editBoundarySource, checkpointPlugin, buildBudgetTransport,
])).digest('hex');

export function projectTaskHarness(build: boolean, bundle?: WorkspaceHarnessBundle) {
  const active = build ? bundle : undefined;
  return { prompt: active?.systemPromptAppend, wording: active?.toolWording ?? 'standard',
    layout: active?.evidenceLayout ?? 'adjacent',
    toolOutput: build ? { max_lines: active?.toolOutputMaxLines ?? 160, max_bytes: active?.toolOutputMaxBytes ?? 8192 } : undefined };
}

export function writeTaskHarnessPlugins(configDir: string, build: boolean): string[] {
  configDir = path.join(configDir, build ? 'odm-build-v2' : 'odm-chat-v2');
  fs.mkdirSync(configDir, { recursive: true });
  const pluginPath = path.join(configDir, 'request-guards.ts');
  fs.writeFileSync(path.join(configDir, 'build-action-recovery.ts'), buildActionRecovery);
  fs.writeFileSync(path.join(configDir, 'build-check-command.ts'), buildCheckCommand);
  fs.writeFileSync(path.join(configDir, 'build-repeat-guard.ts'), buildRepeatGuard);
  fs.writeFileSync(path.join(configDir, 'evidence-placement.ts'), evidencePlacement);
  fs.writeFileSync(path.join(configDir, 'approved-source-files.ts'), approvedSourceFiles);
  fs.writeFileSync(path.join(configDir, 'tool-outcome.ts'), toolOutcome);
  fs.writeFileSync(path.join(configDir, 'project-path.ts'), projectPath);
  fs.writeFileSync(path.join(configDir, 'web-tools.ts'), webTools.replace('../services/desk-web/project-path', './project-path'));
  fs.writeFileSync(pluginPath, requestGuards);
  const checkpointPluginPath = path.join(configDir, 'checkpoint-plugin.ts');
  fs.writeFileSync(path.join(configDir, 'edit-boundary.ts'), editBoundarySource);
  fs.writeFileSync(checkpointPluginPath, checkpointPlugin);
  const budgetPluginPath = path.join(configDir, 'build-budget-transport.ts');
  fs.writeFileSync(budgetPluginPath, buildBudgetTransport);
  // A v2 plugin is a directory with one entry point. Register the guarded
  // agent last so a missing module cannot silently run without its checks.
  fs.writeFileSync(path.join(configDir, 'index.ts'), bridge);
  return [pathToFileURL(configDir).href];
}
