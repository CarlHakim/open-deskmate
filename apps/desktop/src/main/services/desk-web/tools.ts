import fs from 'node:fs';
import path from 'node:path';
import type { BuildQualityCheckKind, HarnessLabCommand } from '@accomplish/shared';
import { stringField, type WebContext } from './context';
import { gitGrants, projectReviewGrants, runtimeGrants, terminalGrants } from '@shared/types/desk-web';
import { projectGit } from './project-git';
import { projectChecks } from './project-checks';
import { fileTools, projectFingerprint, readText } from './tools-files';
import { browserPreset, maskOutput, savePresetInput, startEntries } from './tools-presets';
import { captureProjectCheck, closePreview, previewTools } from './tools-preview';
import { projectPath } from './project-path';
import { buildDevProcessManager as runtime } from '../build-mode/dev-process-manager';
import { buildTerminalManager as terminal } from '../build-mode/terminal-manager';
import { getLatestBuildQualityCheckRun, runBuildQualityChecks } from '../build-mode/quality-checks';
import {
  resolveAgentWorkspaceRoot,
  resolveWorkspaceBaseline,
  readWorkspaceGitDiff,
} from '../build-mode/file-service';
import { loadWorkspaceCheckpoint, pendingCheckpoints } from '../build-mode/workspace-checkpoint';
import * as git from '../build-mode/git-service';
import { gitRecovery, recoveryOps } from './tools-git';
import { listBuildModePresets, upsertBuildModePreset, deleteBuildModePreset } from '../../store/buildModePresets';
import { listBuildTaskSessions } from '../../store/buildTaskHistory';
import { getOllamaConfig } from '../../store/appSettings';
import { resolveSelectedModelForAgent } from '../agent-context';
import { getModelProvider } from '../model-providers';
import { harnessLabCommand } from '../harness-lab/lab';

type Input = Record<string, unknown>;
type Project = { root: string; agentId: string; relative: string; id: string };
const ownedTerminals = new Map<string, { device: string; agent: string; project: string }>();
const busy = new Set<string>();

export function closeWebTools(deviceId: string): void {
  closePreview(deviceId);
  closePreview(deviceId + ':check');
  for (const [id, t] of ownedTerminals) {
    if (t.device !== deviceId) continue;
    ownedTerminals.delete(id);
    void terminal.closeSession(t.agent, id).catch(() => {});
  }
}

function live(ctx: WebContext, p: Project) {
  const current = ctx.project(p.id);
  if (!ctx.active() || current.agentId !== p.agentId || path.relative(current.root, p.root))
    throw Error('Project access changed.');
}
function confirm(input: Input, op: string) {
  if (input.confirm !== op) throw Error('Confirm this action first.');
}

async function terminalTools(ctx: WebContext, p: Project, op: string, input: Input) {
  ctx.require(...terminalGrants);
  const owns = (id: string) => {
    const owner = ownedTerminals.get(id);
    return owner?.device === ctx.deviceId && owner.project === p.id && owner.agent === p.agentId;
  };
  if (op === 'terminals') {
    const snapshot = await terminal.getSnapshot(p.agentId);
    return snapshot.sessions.filter((s) => owns(s.id)).map(({ id, title, running }) => ({ id, title, running }));
  }
  if (op === 'terminalCreate') {
    confirm(input, op);
    if ([...ownedTerminals.values()].filter((t) => t.device === ctx.deviceId).length >= 5)
      throw Error('Close a Web terminal first.');
    const { activeSessionId: id } = await terminal.createSession(p.agentId, p.relative);
    if (!id) throw Error('Cannot open terminal.');
    if (!ctx.active()) {
      await terminal.closeSession(p.agentId, id);
      throw Error('Device revoked.');
    }
    ownedTerminals.set(id, { device: ctx.deviceId, project: p.id, agent: p.agentId });
    return { id };
  }
  const id = stringField(input.id);
  if (!owns(id)) throw Error('Choose a Web terminal on this device.');
  if (op === 'terminalOutput') {
    const first = await terminal.getOutput(p.agentId, id, 0, 2000);
    const entries =
      first.entries.length < 2000
        ? first.entries
        : first.entries.concat((await terminal.getOutput(p.agentId, id, 2000, 2000)).entries);
    let remaining = 128 * 1024;
    const recent = [];
    for (let i = entries.length - 1; i >= 0 && remaining > 0; i--) {
      const entry = entries[i];
      if (entry.seq <= Number(input.after)) break;
      recent.push({ ...entry, text: entry.text.slice(-remaining) });
      remaining -= entry.text.length;
    }
    return { entries: recent.reverse(), nextCursor: entries.at(-1)?.seq ?? 0 };
  }
  if (op === 'terminalRun') return terminal.runCommand(p.agentId, id, stringField(input.command, 8192));
  if (op === 'terminalInput') return terminal.writeInput(p.agentId, id, stringField(input.text, 4096, true));
  if (op === 'terminalStop') return terminal.interruptSession(p.agentId, id);
  if (op === 'terminalClear') return terminal.clearSession(p.agentId, id);
  if (op === 'terminalResize') {
    const { cols, rows } = input;
    if (
      typeof cols !== 'number' ||
      typeof rows !== 'number' ||
      !Number.isInteger(cols) ||
      !Number.isInteger(rows) ||
      cols < 20 ||
      cols > 400 ||
      rows < 5 ||
      rows > 200
    ) {
      throw Error('Choose a terminal size of 20–400 columns and 5–200 rows.');
    }
    return terminal.resizeSession(p.agentId, id, cols, rows);
  }
  if (op === 'terminalClose') {
    ownedTerminals.delete(id);
    await terminal.closeSession(p.agentId, id);
    return true;
  }
  throw Error('Unknown terminal command.');
}

function protectedRepo(p: Project, init: boolean) {
  if (
    ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_INDEX_FILE'].some(
      (key) => process.env[key]
    )
  ) {
    throw Error('Review custom Git paths on the PC.');
  }
  const gitDir = path.join(p.root, '.git');
  const entry = fs.lstatSync(gitDir, { throwIfNoEntry: false });
  if (!entry && init) return false;
  // Do not let Git discover a parent repository, linked worktree, submodule or custom worktree.
  if (!entry?.isDirectory() || entry.isSymbolicLink() || path.relative(gitDir, fs.realpathSync.native(gitDir))) {
    throw Error('Choose a standalone repository rooted in this project.');
  }
  for (const file of ['config', 'HEAD', 'objects', 'refs', 'index', 'commondir', 'objects/info/alternates']) {
    const full = path.join(gitDir, file);
    const stat = fs.lstatSync(full, { throwIfNoEntry: false });
    if (
      (['config', 'HEAD'].includes(file) && !stat?.isFile()) ||
      (['objects', 'refs'].includes(file) && !stat?.isDirectory())
    ) {
      throw Error('Choose a complete repository in this project.');
    }
    if (
      stat &&
      (file === 'commondir' ||
        file === 'objects/info/alternates' ||
        stat.isSymbolicLink() ||
        (stat.isFile() && stat.nlink !== 1) ||
        path.relative(full, fs.realpathSync.native(full)))
    )
      throw Error('Review this repository on the PC.');
  }
  const config = fs.readFileSync(path.join(gitDir, 'config'), 'utf8');
  if (/^\s*(?:worktree\s*=|\[include(?:if)?\b)/im.test(config))
    throw Error('Review repository worktree settings on the PC.');
  return true;
}
async function gitTools(ctx: WebContext, p: Project, op: string, input: Input) {
  ctx.require(...gitGrants);
  const { agentId: a, relative: rel } = p;
  if (!protectedRepo(p, op === 'git' || op === 'gitInit')) {
    if (op === 'git') return { isRepository: false };
    ctx.require('edit');
    confirm(input, op);
    const result = await git.initBuildGitRepository(a, rel);
    if (!result.ok) throw Error(result.message || 'Check Git on the PC.');
    return { ok: result.ok, message: result.message };
  }
  if (op === 'diff') return (await readWorkspaceGitDiff(a, rel)).patch;
  if (op === 'git' && input.inspect === true) {
    const { branch, upstream, inProgressOperation, canMerge, guidance, localCommits, remoteCommits } =
      await git.readBuildGitMismatchSummary(a, rel);
    return { branch, upstream, inProgressOperation, canMerge, guidance, localCommits, remoteCommits };
  }
  const summary = await git.readBuildGitSummary(a, rel, recoveryOps.has(op) ? { lightweight: true } : undefined);
  if (recoveryOps.has(op))
    return gitRecovery(ctx, p, summary, op, input, () => {
      live(ctx, p);
      protectedRepo(p, false);
    });
  const { branch, commit, ahead, behind, files, branches, conflictedCount, isRepository } = summary;
  if (op === 'git') return { branch, commit, ahead, behind, files, branches, conflictedCount, isRepository };
  if (op === 'conflicts') return (await git.readBuildGitConflicts(a, rel)).files;
  if (op === 'stashes') return (await git.listBuildGitStashes(a, rel)).stashes;
  ctx.require('edit');
  confirm(input, op);
  if ((commit ?? '') !== input.commit || (branch ?? '') !== input.branch)
    throw Error('Branch changed. Refresh and review it first.');
  live(ctx, p);
  const selected = () => {
    if (!Array.isArray(input.paths) || !input.paths.length || input.paths.length > 200)
      throw Error('Select individual files.');
    return input.paths.map((v) => {
      const file = stringField(v, 720);
      if (!files.some((f) => f.relativePath === file) || file.startsWith('-'))
        throw Error('Review changed files again.');
      projectPath(p.root, file, true);
      return file;
    });
  };
  const branchName = () => {
    const value = stringField(input.value, 160);
    if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.\/-]*$/.test(value) || value.includes('..'))
      throw Error('Choose a valid branch name.');
    return value;
  };
  const perform = async () => {
    switch (op) {
      case 'gitCommit':
        return git.commitBuildGitChanges(a, rel, stringField(input.value, 4000), selected());
      case 'gitStage':
        return git.stageBuildGitFiles(a, rel, { paths: selected() });
      case 'gitMerge':
        return git.finishBuildGitMerge(a, rel, stringField(input.value, 4000));
      case 'gitBackup':
        return git.resolveBuildGitMismatch(a, rel, { action: 'backup' });
      case 'gitMergeUpstream':
      case 'gitAbortMerge': {
        const sync = await git.readBuildGitMismatchSummary(a, rel);
        live(ctx, p);
        if (sync.branch !== branch || sync.summary.commit !== commit) throw Error('Review this branch again.');
        if (op === 'gitAbortMerge') {
          if (sync.inProgressOperation !== 'merge') throw Error('No active merge.');
          return git.resolveBuildGitMismatch(a, rel, { action: 'abort-merge' });
        }
        const head = sync.remoteCommits[0]?.hash;
        if (
          !sync.canMerge ||
          !head ||
          !sync.upstream ||
          sync.upstream.startsWith('-') ||
          head !== input.head ||
          sync.upstream !== input.upstream
        )
          throw Error('Review the upstream branch again.');
        return git.resolveBuildGitMismatch(a, rel, { action: 'merge', createBackup: true });
      }
      case 'gitCheckout':
        return git.checkoutBuildGitRemoteBranch(a, rel, branchName());
      case 'gitCreate':
        return git.createBuildGitBranch(a, rel, branchName());
      case 'gitSwitch':
        return git.switchBuildGitBranch(a, rel, branchName());
      case 'gitStash':
        return git.createBuildGitStash(a, rel, stringField(input.value, 200, true));
      case 'gitPull':
        return git.pullBuildGitBranch(a, rel);
      case 'gitFetch':
        return git.fetchBuildGitRemote(a, rel);
      case 'gitPush':
        ctx.require('push');
        return git.pushBuildGitBranch(a, rel);
      case 'gitPr':
        ctx.require('push', 'send');
        return git.createBuildGitPullRequest(a, rel, {
          draft: true,
          title: stringField(input.value, 200),
          body: stringField(input.body ?? '', 5000, true),
        });
      default:
        throw Error('Unknown Git operation.');
    }
  };
  const result = await perform();
  if (!result.ok) throw Error(result.message || 'Check Git on the PC.');
  return { message: result.message };
}

async function labTools(ctx: WebContext, p: Project, op: string, input: Input) {
  ctx.require('lab');
  const model = resolveSelectedModelForAgent(p.agentId);
  const url =
    model?.provider === 'ollama' ? getOllamaConfig()?.baseUrl : model && getModelProvider(model.provider)?.baseUrl;
  const run = (command: HarnessLabCommand) =>
    harnessLabCommand(p.root, p.agentId, model, url || undefined, command);
  if (op === 'lab') return run({ action: 'view' });
  if (op !== 'labCommand') throw Error('Invalid experiment action.');
  const action = stringField(input.action);
  confirm(input, action);
  ctx.require('trusted', 'approve');
  const view = await run({ action: 'view' });
  live(ctx, p);
  switch (action) {
    case 'enable':
    case 'disable':
      return run({ action });
    case 'listPlaybooks':
    case 'listRecorded':
    case 'exportAudit':
      ctx.require('history', 'files');
      return run({ action });
    case 'recordBuilds':
      ctx.require('history', 'files');
      if (typeof input.enabled !== 'boolean') throw Error('Confirm the recording preference.');
      return run({ action, enabled: input.enabled });
    case 'compareRecorded':
      ctx.require('history', 'files');
      return run({ action, left: stringField(input.left), right: stringField(input.right) });
    case 'resetBaseline':
      if (!view.labBaselineId || view.labBaselineId !== input.id) throw Error('Review the baseline again.');
      return run({ action });
    case 'useBaseline':
    case 'replay':
    case 'prepareRepeat':
    case 'prepareModelComparison':
    case 'answerShown': {
      const trial = view.trials.find((t) => t.id === input.id);
      if (!trial) throw Error('Review this trial again.');
      if (action === 'answerShown')
        return run({ action, trialId: trial.id, publication: stringField(input.publication) });
      if (trial.digest !== input.digest) throw Error('Review this trial again.');
      if (trial.kind === 'source') ctx.require('execute');
      if (action === 'prepareModelComparison')
        return run({ action, trialId: trial.id, tokenLimit: Number(input.tokenLimit) });
      return run({ action, trialId: trial.id });
    }
    case 'prepare': {
      const kind = input.kind;
      if (
        kind !== 'source' &&
        kind !== 'prompt' &&
        kind !== 'wording' &&
        kind !== 'layout' &&
        kind !== 'settings' &&
        kind !== 'delegation'
      )
        throw Error('Choose a candidate type.');
      if (kind === 'source') ctx.require('execute');
      if (input.playbookDigest) ctx.require('history', 'files');
      return run({
        action,
        kind,
        value: stringField(input.value, 64000),
        tokenLimit: kind === 'source' ? 0 : Number(input.tokenLimit),
        playbookDigest: input.playbookDigest ? stringField(input.playbookDigest) : undefined,
      });
    }
    case 'prepareSeries':
      return run({
        action,
        maxTokens: Number(input.tokenLimit),
        maxGenerations: Number(input.generations),
        noGainLimit: Number(input.noGainLimit),
      });
    case 'runSeries':
    case 'resumeSeries':
    case 'cancelSeries': {
      const series = view.automation;
      if (!series || input.id !== series.id) throw Error('This series is no longer available.');
      if (action !== 'cancelSeries') {
        ctx.require('execute', 'increase');
        if (series.maxTokens !== input.tokenLimit) throw Error('Review the series allowance again.');
      }
      return run({ action, seriesId: series.id });
    }
    case 'grantSeriesDeployment':
      ctx.require('execute', 'increase');
      return run({ action, enabled: input.enabled === true });
    case 'run':
    case 'resume':
    case 'cancel':
    case 'activate': {
      const trial = view.trials.find((t) => t.id === input.id);
      if (!trial) throw Error('Refresh the lab and choose an experiment.');
      if (action === 'activate') {
        if (trial.digest !== input.digest) throw Error('The candidate changed.');
        return run({ action, trialId: trial.id, digest: trial.digest, generation: Number(input.generation) });
      }
      if (action !== 'cancel') {
        ctx.require('increase');
        if (trial.kind === 'source') ctx.require('execute');
        if (trial.tokenLimit !== input.tokenLimit) throw Error('Review the allowance again.');
      }
      return run({ action, trialId: trial.id });
    }
    case 'rollback':
      return run({ action, generation: Number(input.generation) });
    default:
      throw Error('Choose a supported experiment action.');
  }
}

async function projectTools(ctx: WebContext, p: Project, op: string, input: Input): Promise<unknown> {
  const { agentId: a, relative: rel, root } = p;
  if (op === 'upload' || op === 'unzip') ctx.require('upload');
  // These project-only reads never enter the shell, native Git or script runners.
  if (op === 'projectGit' || op === 'projectChecks' || op === 'projectSummary') {
    ctx.require(...projectReviewGrants);
    if (op === 'projectGit') return projectGit(ctx, p.id);
    const last = getLatestBuildQualityCheckRun(a, rel);
    const previous =
      last && !path.relative(last.workspaceRoot, root)
        ? {
            status: last.status,
            startedAt: last.startedAt,
            checks: last.checks.map(({ kind, status }) => ({ kind, status })),
          }
        : undefined;
    if (op === 'projectSummary') {
      try {
        const pkg = JSON.parse(readText(root, 'package.json').text.replace(/^\uFEFF/, ''));
        // Return recognised labels only. Private dependency names, script
        // contents, paths and registry URLs never belong on the overview.
        const technologies = Object.entries({
          react: 'React', next: 'Next.js', vue: 'Vue', nuxt: 'Nuxt', svelte: 'Svelte',
          '@angular/core': 'Angular', astro: 'Astro', typescript: 'TypeScript',
          vite: 'Vite', tailwindcss: 'Tailwind CSS', electron: 'Electron', express: 'Express',
        }).filter(([name]) => [pkg?.dependencies, pkg?.devDependencies].some(
          (group) => group && typeof group === 'object' && typeof group[name] === 'string'
        )).map(([,label]) => label);
        return {
          ...(technologies.length ? { technologies } : {}),
          packageName: typeof pkg?.name === 'string' ? pkg.name.slice(0, 200) : undefined,
          packageVersion: typeof pkg?.version === 'string' ? pkg.version.slice(0, 100) : undefined,
          previous,
        };
      } catch {
        return { previous };
      }
    }
    return projectChecks(ctx, p.id, root);
  }
  if (op === 'frame' || op.startsWith('preview')) return previewTools(ctx, p.id, root, a, op, input);
  if (op.startsWith('terminal')) return terminalTools(ctx, p, op, input);
  if (op.startsWith('lab')) return labTools(ctx, p, op, input);
  if (op.startsWith('git') || ['diff', 'stashes', 'conflicts'].includes(op)) return gitTools(ctx, p, op, input);
  if (op === 'checkpoints' || op === 'checkpointResolve' || op === 'checkpointDiff') {
    ctx.require('files', 'trusted');
    if (op === 'checkpoints') {
      return listBuildTaskSessions({ agentId: a, includeArchived: true, limit: 100 })
        .sessions.filter(
          (s) => !path.relative(root, path.resolve(resolveAgentWorkspaceRoot(a), s.workspaceRelativePath || '.'))
        )
        .flatMap((s) => pendingCheckpoints(a, root, s.id).map((c) => ({ ...c, title: s.title })));
    }
    const id = stringField(input.id);
    const current = loadWorkspaceCheckpoint(id);
    if (!current || current.agentId !== a || path.relative(root, current.workspaceRoot))
      throw Error('This checkpoint is unavailable.');
    if (op === 'checkpointDiff') return (await readWorkspaceGitDiff(a, rel, { baselineId: id })).patch;
    ctx.require('approve', 'edit');
    const decision = input.decision;
    if (decision !== 'approve' && decision !== 'reject') throw Error('Review the changes.');
    confirm(input, decision);
    return resolveWorkspaceBaseline(a, id, decision);
  }
  if (op === 'fingerprint') {
    ctx.require('files', 'trusted', 'execute');
    const details = projectFingerprint(root);
    if (!protectedRepo(p, true)) return { ...details, git: { available: false } };
    const summary = await git.readBuildGitSummary(a, rel, { lightweight: true });
    live(ctx, p);
    return {
      ...details,
      git: {
        available: summary.isRepository,
        branch: summary.branch,
        commit: summary.commit,
        shortCommit: summary.commit?.slice(0, 7),
        dirty: summary.hasChanges,
      },
    };
  }
  if (op === 'runtime' || op === 'logs' || op === 'clearLogs') {
    ctx.require('preview');
    if (op === 'clearLogs') {
      ctx.require('trusted', 'execute', 'edit');
      confirm(input, op);
    }
    const state = await runtime.getActiveSnapshot(a);
    if (path.relative(state.workspaceRoot, root)) {
      if (op !== 'runtime') throw Error('No logs for this project.');
      return { status: 'stopped', other: ['running', 'starting'].includes(state.runtime.status) };
    }
    if (op === 'logs') {
      ctx.require('trusted', 'execute');
      return runtime.getProjectLogs(a, root).map(maskOutput(listBuildModePresets(a).presets));
    }
    const { status, buildStatus, healthy, startedAt } = state.runtime;
    // The native runtime keeps one log and diagnostic buffer per agent.
    // Never clear it from a device authorised for a single child project.
    const canClear =
      ['trusted', 'execute', 'edit'].every((key) => ctx.grants.includes(key)) &&
      ctx.projects().some((project) => {
        if (project.agentId !== a) return false;
        try {
          return !path.relative(ctx.project(project.id).root, resolveAgentWorkspaceRoot(a));
        } catch {
          return false;
        }
      });
    if (op === 'clearLogs') {
      if (!canClear) throw Error('Clear logs on the PC. This action needs the whole agent workspace.');
      if (!startedAt || input.startedAt !== startedAt) throw Error('The active runtime changed. Refresh first.');
      live(ctx, p);
      await runtime.clearLogs(a);
      return true;
    }
    return { status, buildStatus, healthy, startedAt, canClear };
  }
  if (
    [
      'start',
      'stop',
      'restart',
      'build',
      'runOnce',
      'checks',
      'runChecks',
      'presets',
      'presetSave',
      'presetDelete',
    ].includes(op)
  ) {
    ctx.require(...runtimeGrants);
    const presets = listBuildModePresets(a);
    const same = (name: string) => !path.relative(root, path.resolve(resolveAgentWorkspaceRoot(a), name));
    const visible = presets.presets.filter((s) => same(s.workspaceRelativePath));
    const preset = visible.find((s) => s.id === input.preset);
    if (input.preset && !preset) throw Error('Choose a preset for this project.');
    if (op === 'presets') return visible.map(browserPreset);
    if (op === 'checks') {
      const run = getLatestBuildQualityCheckRun(a, rel);
      if (!run || path.relative(run.workspaceRoot, root)) return null;
      const mask = maskOutput(visible);
      return {
        ...run,
        workspaceRoot: undefined,
        checks: run.checks.map(({ artifactPath: _, command: __, summary, output, ...check }) => ({
          ...check,
          summary: mask(summary),
          output: check.kind === 'preview' ? undefined : output && mask(output),
        })),
      };
    }
    confirm(input, op);
    if (preset && input.updatedAt !== preset.updatedAt)
      throw Error('This preset changed. Reload before continuing.');
    if (op === 'presetSave') {
      ctx.require('edit');
      return { id: upsertBuildModePreset(savePresetInput(a, rel, preset, input)).id };
    }
    if (op === 'presetDelete' && preset) {
      ctx.require('edit');
      return deleteBuildModePreset(a, preset.id);
    }
    const current = await runtime.getActiveSnapshot(a);
    const active = ['running', 'starting'].includes(current.runtime.status);
    const owned = !path.relative(current.workspaceRoot, root);
    if (!owned && active) throw Error('Another project is running for this agent.');
    live(ctx, p);
    const target = { agentId: a, workspaceRelativePath: rel };
    if (op === 'runChecks') {
      const activePreset = presets.presets.find((s) => s.id === presets.activePresetId);
      if (activePreset && !same(activePreset.workspaceRelativePath))
        throw Error('Clear the other project’s active preset on the PC first.');
      const options: BuildQualityCheckKind[] = ['lint', 'test', 'typecheck', 'build', 'runtime-health', 'preview'];
      const kinds = options.filter((k) => Array.isArray(input.kinds) && input.kinds.includes(k));
      if (!kinds.length) throw Error('Select a check.');
      if (kinds.includes('preview')) ctx.require('preview');
      const commands = preset?.commands;
      const run = await runBuildQualityChecks(
        {
          ...target,
          kinds,
          trigger: 'manual',
          commandOverrides: commands && {
            lint: commands.lintCommand,
            test: commands.testCommand,
            typecheck: commands.typecheckCommand,
            build: commands.buildCommand,
          },
        },
        {
          expectedRoot: root,
          isolatedPreview: () => {
            live(ctx, p);
            return captureProjectCheck(ctx, p.id, root, a);
          },
        }
      );
      return { status: run.status };
    }
    const profile = preset?.envProfiles.find((e) => e.id === preset.activeEnvProfileId);
    if (op !== 'stop' && profile && profile.id !== input.environment)
      throw Error('Confirm the active environment before running.');
    const envOverrides = profile?.variables;
    if (op === 'build' || op === 'runOnce') {
      const { result } =
        op === 'runOnce'
          ? await runtime.runStartCommandOnce(a, rel, envOverrides, preset?.commands.runCommand)
          : await runtime.runBuildCommand({
              ...target,
              commandOverride: preset?.commands.buildCommand,
              envOverrides,
            });
      return { message: maskOutput(visible)(result.summary) };
    }
    const start = () =>
      runtime.startDevelopmentProcess({
        ...target,
        commandOverride: preset?.commands.startCommand,
        startEntries: startEntries(root, preset),
        envOverrides,
      });
    if (op === 'start') {
      if (active) throw Error('A project is already running.');
      await start();
      return true;
    }
    if (!owned || !active || current.runtime.startedAt !== input.startedAt)
      throw Error('Runtime changed. Refresh and try again.');
    if (op === 'stop') {
      await runtime.stopProcess(a);
      return true;
    }
    if (op === 'restart') {
      await runtime.stopProcess(a);
      live(ctx, p);
      await start();
      return true;
    }
    throw Error('Choose a preset.');
  }
  return fileTools(ctx, p.root, op, input);
}

export async function tools(ctx: WebContext, op: string, input: Input): Promise<unknown> {
  const id = stringField(input.project);
  const { root, agentId } = ctx.project(id);
  const relative = path.relative(resolveAgentWorkspaceRoot(agentId), root).split(path.sep).join('/') || '.';
  if (
    !ctx.active() ||
    path.isAbsolute(relative) ||
    relative === '..' ||
    relative.startsWith('../') ||
    path.relative(root, fs.realpathSync.native(root))
  )
    throw Error('Choose a project inside the agent workspace.');
  const p = { root, agentId, relative, id };
  const lock =
    /^(?:git[A-Z]|checkpointResolve|terminalCreate|clearLogs|start$|restart$|stop$|build$|runChecks|runOnce|presetSave|presetDelete|labCommand)/.test(
      op
    );
  if (lock && busy.has(agentId)) throw Error('Another project action is still running. Refresh after it finishes.');
  if (lock) busy.add(agentId);
  try {
    return await projectTools(ctx, p, op, input);
  } finally {
    if (lock) busy.delete(agentId);
  }
}
