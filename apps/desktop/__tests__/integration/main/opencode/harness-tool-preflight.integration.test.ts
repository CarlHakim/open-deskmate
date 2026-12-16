import { expect, it, vi } from 'vitest';
import path from 'node:path';
import { inspectToolExposure } from '@main/services/harness-lab/tool-preflight';
import { setToolDiscoveryAuditHook } from '@main/services/toolsets';
vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => path.resolve('.'), getPath: () => process.env.TEMP || '/tmp' } }));

it.each(['standard', 'examples'] as const)('calls shipped MCP tools with the %s descriptions over stdio and the scoped HTTP bridge', async mode => {
  const normalProfileAudit = vi.fn();
  setToolDiscoveryAuditHook(normalProfileAudit);
  try {
    const report = await inspectToolExposure(mode);
    console.info('Installed runtime-log MCP exposure', mode, JSON.stringify(report.exposures));
    expect(report.connectorsPassed).toBe(true);
    expect(report.staticPassed).toBeGreaterThan(0);
    expect(report.exposures).toMatchObject([
      { mode: 'full', firstChoice: true, invocationPassed: true, restarts: 0 },
      { mode: 'deferred', firstChoice: true, invocationPassed: true, restarts: 1 },
    ]);
    expect(report.exposures[1].initialBytes).toBeGreaterThan(0);
    expect(report.exposures[0].initialBytes).toBeGreaterThan(report.exposures[1].initialBytes);
    expect(report.negative.map(fixture => fixture.fixture)).toEqual(['unknown tool', 'unavailable service', 'wrong output', 'expired lease']);
    for (const fixture of report.negative) expect(fixture).toMatchObject({ ready: false, invocationPassed: false });
    expect(normalProfileAudit).not.toHaveBeenCalled();
  } finally { setToolDiscoveryAuditHook(undefined); }
}, 90_000);
