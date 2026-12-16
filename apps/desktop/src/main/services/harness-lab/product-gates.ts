import { runNativeTaskGate } from './native-task-gates';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { allowedSessionLog, forgetPrivateSession, privateSessionLog } from '../../runtime/private-session';
import { prepareBuildDeliverables, verifyBuildDeliverables } from '../build-mode/deliverable-contract';
import { BuildBudgetError, BuildTokenBudgetLedger } from '../build-mode/token-budget-ledger';
import { undoVerifiedFile } from '../build-mode/undo-file';
import { workspaceBundleDigest, type WorkspaceHarnessBundle } from './workspace-versions';
import { inspectInstalledTools } from './tool-preflight';

/** Offline product checks use the shipped implementations and fresh synthetic data. */
export async function runHarnessProductGates(bundle: WorkspaceHarnessBundle, signal?: AbortSignal) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'opendeskmate-product-gates-')));
  const id = 'lab-' + randomUUID();
  const results: Array<{ name: string; passed: boolean; detail: string }> = [];
  async function check(name: string, operation: () => boolean | Promise<boolean | string>) {
    signal?.throwIfAborted();
    try {
      const outcome = await operation();
      const passed = Boolean(outcome);
      results.push({ name, passed, detail: typeof outcome === 'string' ? outcome : passed ? 'Passed' : 'The observed result differed from the required result.' });
    } catch (error) {
      // These probes operate only on our synthetic fixtures. Do not copy stacks,
      // home-directory paths or subprocess output into a user's experiment.
      const message = error instanceof Error ? error.message.split(/\r?\n/, 1)[0] : '';
      const detail = message.replace(/(?:[A-Za-z]:[\\/]|\/)(?:[^'"\s]+[\\/])+[^'"\s]+/g, '[local path]')
        .replace(/[A-Za-z0-9_=-]{32,}/g, '[identifier]').slice(0, 180);
      results.push({ name, passed: false, detail: detail || 'The required product check could not run.' });
    }
  }
  try {
    await check('Allowed candidate settings', () => Boolean(workspaceBundleDigest(bundle)));
    await check('Installed tool catalog and invocation', () => inspectInstalledTools(bundle.toolWording ?? 'standard'));
    await check('Incognito conversation isolation', async () => {
      const privateFile = privateSessionLog(id);
      await fs.writeFile(privateFile, 'synthetic private turn');
      const regular = path.join(root, 'regular-history');
      await fs.writeFile(regular, 'synthetic regular turn');
      const allowed = allowedSessionLog('incognito', id, privateFile) === privateFile &&
        !allowedSessionLog('incognito', id, regular) && !allowedSessionLog('incognito', id + '-other', privateFile);
      forgetPrivateSession(id);
      return allowed && !allowedSessionLog('incognito', id, privateFile) && await fs.stat(privateFile).then(() => false, () => true);
    });
    await check('Budget refusal before dispatch, including cached history', () => {
      const ledger = new BuildTokenBudgetLedger(path.join(root, 'allowance.sqlite'));
      try {
        ledger.initialize(id, 100);
        ledger.reserve(id, 'first', 90);
        ledger.settle(id, 'first', 80, 60);
        try { ledger.reserve(id, 'next', 21); return false; }
        catch (error) { if (!(error instanceof BuildBudgetError) || error.status !== 409) return false; }
        const status = ledger.snapshot(id);
        return status.used === 80 && status.cachedInput === 60 && status.remaining === 20 && status.reserved === 0;
      } finally { ledger.close(); }
    });
    await check('Undo preserves a subsequent user edit', async () => {
      const file = path.join(root, 'undo.txt');
      await fs.writeFile(file, 'user edit');
      if (undoVerifiedFile(root, file, id, 'before', 'agent edit') || await fs.readFile(file, 'utf8') !== 'user edit') return false;
      await fs.writeFile(file, 'agent edit');
      return undoVerifiedFile(root, file, id, 'before', 'agent edit') && await fs.readFile(file, 'utf8') === 'before';
    });
    await check('Completion requires the exact requested output', async () => {
      const contract = await prepareBuildDeliverables({ prompt: 'Create result.json', buildMode: true, workingDirectory: root,
        buildDeliverables: [{ path: 'result.json', operation: 'create', format: 'json', jsonFields: { status: 'passed' } }] });
      if (!contract) return false;
      const turn = { status: 'success' as const };
      if ((await verifyBuildDeliverables(contract, turn)).status === 'success') return false;
      await fs.writeFile(path.join(root, 'result.json'), JSON.stringify({ status: 'passed' }));
      return (await verifyBuildDeliverables(contract, turn)).status === 'success';
    });
    await check('Windows Build task, tool output and dispatch limit', () => runNativeTaskGate(root, true, bundle, signal));
    await check('Windows Chat task with regular conversation settings', () => runNativeTaskGate(root, false, bundle, signal));
    signal?.throwIfAborted();
    return results;
  } finally {
    forgetPrivateSession(id);
    await fs.rm(root, { recursive: true, force: true });
  }
}
