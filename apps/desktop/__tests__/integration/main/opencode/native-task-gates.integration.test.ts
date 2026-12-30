import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { expect, it, vi } from 'vitest';
import { runNativeTaskGate } from '@main/services/harness-lab/native-task-gates';
import { installedCli, installedCliVersion } from './installed-cli';

vi.mock('@main/opencode/cli-path', () => ({
  getOpenCodeCliPath: () => ({ command: installedCli, args: [] }),
  getBundledOpenCodeVersion: () => installedCliVersion,
}));

it.runIf(process.platform === 'win32')('exposes only project read on restricted Web even with permissive desktop tools', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'odm-web-tools-'));
  try {
    expect(await runNativeTaskGate(root, true, {}, undefined, 'project-read')).toBe(true);
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}, 120_000);

it.runIf(process.platform === 'win32').each([true, false])('runs the shipped task pipeline on synthetic input, Build=%s', async build => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'odm-native-gates-'));
  try {
    const candidate = {
      systemPromptAppend: 'Use the lab fixture evidence.',
      toolOutputMaxLines: 48,
      evidenceLayout: 'recent' as const,
    };
    expect(await runNativeTaskGate(root, build, candidate)).toBe(true);
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}, 120_000);
