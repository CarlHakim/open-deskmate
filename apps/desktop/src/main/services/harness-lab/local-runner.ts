import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync, promises as fs, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app } from 'electron';
import { getBundledNodePaths } from '../../utils/bundled-node';
import baselineSource from '../context/compaction-thresholds.ts?raw';

export { baselineSource };
export const sourceModule = 'services/context/compaction-thresholds.ts';
export const suggestedSource = baselineSource.replace(' : 0.03;', ' : 0.04;').replace(' : 0.07;', ' : 0.08;');

let installedCli: string | undefined;
let discovery: Promise<void> | undefined;
let runtimeVerified = false;
// SHA-256 of win-{arch}/node.exe from the v22.23.5 release SHASUMS256.txt.
const guestDigests: Record<string,string> = {
  x64: '247e9693d316da9857e44990e5e11709f596f18112251b8026ec6eed80bdf38a',
  arm64: 'c2eaa48231229b966bfef21554df203221862a9fc94ec2a6908aad5eaa6c0ba0',
};
async function matchesGuestRuntime(file: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex') === guestDigests[process.arch];
}
export function discoverSandbox(): Promise<void> {
  if (process.platform !== 'win32') return Promise.resolve();
  return discovery ??= (async () => {
    let system: string;
    try { system = realpathSync.native('\\\\?\\GLOBALROOT\\SystemRoot\\System32'); }
    catch { return; }
    const inbox = path.join(system, 'wsb.exe');
    if (existsSync(inbox)) { installedCli = inbox; return; }
    // Resolve the OS-registered Microsoft package. Never spawn the per-user
    // WindowsApps execution alias or a binary discovered through PATH.
    const ps = path.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const query = "$env:PSModulePath = $PSHOME + '\\Modules'; $p = Appx\\Get-AppxPackage -Name MicrosoftWindows.WindowsSandbox | Where-Object { $_.PublisherId -eq 'cw5n1h2txyewy' -and $_.SignatureKind -in @('System','Store') } | Select-Object -First 1; if ($p) { [Console]::Write($p.InstallLocation) }";
    try {
      const { stdout } = await promisify(execFile)(ps, ['-NoProfile', '-NonInteractive', '-Command', query], { windowsHide: true, timeout: 5000, maxBuffer: 8192 });
      const dir = stdout.trim();
      if (path.isAbsolute(dir) && /^MicrosoftWindows\.WindowsSandbox_[\w.\-]+__cw5n1h2txyewy$/i.test(path.basename(dir))) {
        const cli = path.join(dir, 'wsb.exe');
        if (existsSync(cli)) installedCli = cli;
      }
    } catch { /* Treat unavailable package or management tooling as unsupported. */ }
  })().then(async () => {
    const node = installedCli && guestNode();
    runtimeVerified = !!node && await matchesGuestRuntime(node).catch(() => false);
  });
}

function guestNode(): string | undefined {
  const bundled = getBundledNodePaths()?.nodePath;
  if (bundled && existsSync(bundled)) return bundled;
  if (app.isPackaged) return undefined;
  const root = path.join(app.getAppPath(), 'resources', 'nodejs', 'win32-' + process.arch);
  const dev = path.join(root, 'node-v22.23.5-win-' + process.arch, 'node.exe');
  return existsSync(dev) ? dev : undefined;
}

export function sourceRunnerIssue(): string | undefined {
  if (!installedCli) return 'Enable Windows Sandbox and install its wsb command-line interface (Windows 11 24H2 or newer). Restart OpenDeskMate after setup.';
  if (!runtimeVerified) return 'This installation is missing the release-matched Node.js worker. Reinstall OpenDeskMate to restore it.';
  return undefined;
}

// The sandbox CLI forwards a guest exit code but does not support guest stdout.
// Only two predicted booleans leave the guest. The host owns the expected answers.
const RESULT_BASE = 16140;
const configuration = '<Configuration><Networking>Disable</Networking><VGpu>Disable</VGpu><ClipboardRedirection>Disable</ClipboardRedirection><AudioInput>Disable</AudioInput><VideoInput>Disable</VideoInput><PrinterRedirection>Disable</PrinterRedirection><MemoryInMB>2048</MemoryInMB></Configuration>';

function command(file: string, args: string[], signal?: AbortSignal, timeout = 60_000): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout, signal, maxBuffer: 32_768 }, error => {
      if (!error) return resolve(0);
      if (typeof error.code === 'number' && !error.killed && !signal?.aborted) return resolve(error.code);
      reject(new Error(signal?.aborted ? 'Trial cancelled.' : 'Windows Sandbox could not complete its command.'));
    });
  });
}

async function mustSucceed(cli: string, args: string[], signal?: AbortSignal) {
  if (await command(cli, args, signal) !== 0) throw new Error('Windows Sandbox rejected the request. Check that the feature and virtualization are enabled.');
}

export interface CompactionCase { limit: number; remaining: number }
function scratchDirectory(id: string) {
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)) throw new Error('Invalid experiment worker ID.');
  return path.join(os.tmpdir(), 'opendeskmate-trial-' + id);
}
async function removeScratch(id: string) {
  const folder = scratchDirectory(id);
  const stat = await fs.lstat(folder).catch(() => undefined);
  if (!stat || !stat.isDirectory() || stat.isSymbolicLink()) return;
  const marker = await fs.readFile(path.join(folder, 'trial-id'), 'utf8').catch(() => '');
  if (marker === id) await fs.rm(folder, { recursive: true, force: true });
}
export async function runIsolatedSource(source: string, inputs: CompactionCase[], signal: AbortSignal,
  rememberSandbox: (id: string | null) => void): Promise<number[][]> {
  await discoverSandbox();
  const cli = installedCli;
  const node = guestNode();
  if (!cli || !node || !runtimeVerified) throw new Error(sourceRunnerIssue());
  const sandboxId = randomUUID();
  const hostDir = scratchDirectory(sandboxId);
  await fs.mkdir(hostDir);
  await fs.writeFile(path.join(hostDir, 'trial-id'), sandboxId, { flag: 'wx' });
  rememberSandbox(sandboxId);
  try {
    signal.throwIfAborted();
    const isolatedRuntime = path.join(hostDir, 'node.exe');
    await fs.copyFile(node, isolatedRuntime);
    if (!await matchesGuestRuntime(isolatedRuntime)) throw new Error('The isolated worker does not match the reviewed release.');
    await fs.writeFile(path.join(hostDir, 'policy.mts'), source);
    // Only this static bootstrap is invoked as guest SYSTEM. The candidate runs
    // under the limited LocalService principal. It cannot change the task or
    // trusted bootstrap and receives no writable host mapping.
    await fs.writeFile(path.join(hostDir, 'run.ps1'), [
      'param([ValidateRange(0,100)][int]$Case)',
      "$ErrorActionPreference = 'Stop'",
      // Run from a guest-only, read-only copy. The service account need not
      // have a host share session. Refuse execution if a network adapter is up.
      "if (@(Get-NetAdapter | Where-Object Status -eq 'Up').Count) { exit 1 }",
      "$stage = 'C:\\ProgramData\\OpenDeskMateHarness'",
      'if ($Case -eq 0) {',
      '  New-Item -Type Directory -Path $stage -ErrorAction Stop | Out-Null',
      "  & C:\\Windows\\System32\\icacls.exe $stage /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-19:(OI)(CI)RX' '*S-1-5-32-544:(OI)(CI)F' | Out-Null",
      '  if ($LASTEXITCODE -ne 0) { exit 1 }',
      "  Copy-Item -Path 'C:\\Harness\\*' -Destination $stage -ErrorAction Stop",
      '}',
      "$name = 'OpenDeskMateTrial' + $Case",
      '$action = New-ScheduledTaskAction -Execute ($stage + "\\node.exe") -Argument ("--permission --allow-fs-read={0} {0}\\case-{1}.mjs" -f $stage,$Case)',
      "$principal = New-ScheduledTaskPrincipal -UserId 'S-1-5-19' -LogonType ServiceAccount -RunLevel Limited",
      'Register-ScheduledTask -TaskName $name -Action $action -Principal $principal -Force | Out-Null',
      'Start-ScheduledTask -TaskName $name',
      '$deadline = [DateTime]::UtcNow.AddSeconds(12)',
      'do { Start-Sleep -Milliseconds 100; $info = Get-ScheduledTaskInfo -TaskName $name; $state = (Get-ScheduledTask -TaskName $name).State } until (($state -eq "Ready" -and $info.LastRunTime.Year -gt 2000) -or [DateTime]::UtcNow -gt $deadline)',
      'if ($state -ne "Ready" -or $info.LastRunTime.Year -le 2000) { exit 1 }',
      'exit $info.LastTaskResult',
    ].join('\r\n'));
    // This directory contains public synthetic inputs only. No desktop workspace,
    // secrets, scorer, holdout answer, or writable host directory is ever shared.
    await Promise.all(inputs.map((input, i) => fs.writeFile(path.join(hostDir, 'case-' + i + '.mjs'), [
      "import { computeCompactionThresholds } from './policy.mts';",
      'const v = computeCompactionThresholds({contextLimitTokens: ' + input.limit + '});',
      'if (!Number.isSafeInteger(v.triggerTokens) || !Number.isSafeInteger(v.targetTokens)) process.exit(1);',
      'process.exit(' + RESULT_BASE + ' + Number(' + input.remaining + ' < v.triggerTokens) + 2 * Number(' + input.remaining + ' >= v.targetTokens));',
    ].join('\n'))));
    await mustSucceed(cli, ['start', '--id', sandboxId, '--config', configuration], signal);
    await mustSucceed(cli, ['share', '--id', sandboxId, '-f', hostDir, '-s', 'C:\\Harness'], signal);
    const observations: number[][] = [];
    for (let i = 0; i < inputs.length; i++) {
      signal.throwIfAborted();
      const code = await command(cli, ['exec', '--id', sandboxId, '-r', 'System', '-c',
        'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File C:\\Harness\\run.ps1 -Case ' + i], signal, 25_000);
      if (code < RESULT_BASE || code > RESULT_BASE + 3) throw new Error('The isolated module did not return a valid prediction.');
      const bits = code - RESULT_BASE;
      observations.push([bits & 1, (bits >> 1) & 1]);
    }
    return observations;
  } finally {
    try {
      if (!await stopTrialSandbox(sandboxId)) throw new Error('Windows could not confirm sandbox cleanup. The lab will retry on next launch.');
      rememberSandbox(null);
    }
    finally { await removeScratch(sandboxId); }
  }
}

export async function stopTrialSandbox(id: string): Promise<boolean> {
  await discoverSandbox();
  const cli = installedCli;
  if (cli && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)) {
    if (await command(cli, ['stop', '--id', id], undefined, 30_000) === 0) {
      await removeScratch(id);
      return true;
    }
    // A previous shutdown can have already removed this ID. Resolve the
    // ambiguity without stopping any sandbox outside this experiment.
    const result = await promisify(execFile)(cli, ['list', '--raw'], { windowsHide: true, timeout: 5000, maxBuffer: 32_768 });
    const sessions = JSON.parse(result.stdout);
    const gone = Array.isArray(sessions) && !JSON.stringify(sessions).toLowerCase().includes(id.toLowerCase());
    if (gone) await removeScratch(id);
    return gone;
  }
  return false;
}
