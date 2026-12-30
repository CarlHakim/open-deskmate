import { spawn } from 'node:child_process';
import path from 'node:path';

// Each check must consult Windows *now*, including for requests made by the
// project itself. Reusing an earlier positive result would miss a port takeover.
// Keep one private pipe per view instead of starting netstat for every frame.
// The helper only accepts '?' and only returns whether our own listener matches.
const monitor = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class PreviewListener {
  [DllImport("iphlpapi.dll", ExactSpelling=true)]
  private static extern uint GetExtendedTcpTable([Out] byte[] rows, ref int length, bool order,
    uint family, int tableClass, uint reserved);

  // AF_INET, TCP_TABLE_OWNER_PID_LISTENER. Each MIB_TCPROW_OWNER_PID has six DWORDs.
  public static bool Matches(int port, int owner) {
    int size = 16384;
    for (int attempt = 0; attempt < 3 && size >= 4 && size <= 4194304; ++attempt) {
      byte[] rows = new byte[size];
      uint err = GetExtendedTcpTable(rows, ref size, false, 2, 3, 0);
      if (err == 122) continue;
      if (err != 0) throw new InvalidOperationException();
      int count = BitConverter.ToInt32(rows, 0);
      if (count < 0 || count > (rows.Length - 4) / 24) throw new InvalidOperationException();
      bool found = false;
      for (int i = 0; i < count; ++i) {
        int row = 4 + 24 * i;
        if (rows[row + 8] * 256 + rows[row + 9] != port) continue;
        int address = BitConverter.ToInt32(rows, row + 4);
        if (address != 0 && address != 0x0100007f) continue;
        if (BitConverter.ToInt32(rows, row + 20) != owner) return false;
        found = true;
      }
      return found;
    }
    throw new InvalidOperationException();
  }
}
'@
[Console]::WriteLine('ready')
while ([Console]::ReadLine() -eq '?') {
  [Console]::WriteLine([int][PreviewListener]::Matches(PORT_NUMBER, OWNER_NUMBER))
}
`;

export function watchPreviewOwner(port: number, owner: number, fallback: () => Promise<boolean>) {
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535 || !Number.isSafeInteger(owner) || owner <= 0)
    throw Error('Invalid project listener.');
  const system = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  const child = spawn(
    path.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    [
      '-NoProfile',
      '-NoLogo',
      '-NonInteractive',
      '-Command',
      monitor.replace('PORT_NUMBER', String(port)).replace('OWNER_NUMBER', String(owner)),
    ],
    { windowsHide: true, cwd: system, stdio: ['pipe', 'pipe', 'ignore'] }
  );
  let ready = false;
  let stopped = false;
  let waiting: ((value: boolean | undefined) => void) | undefined;
  let buffer = '';
  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(deadline);
    waiting?.(undefined);
    child.stdin.destroy();
    child.kill();
  };
  let deadline = setTimeout(stop, 12000);
  child.once('error', stop);
  child.once('exit', stop);
  child.stdin.once('error', stop);
  child.stdout.once('error', stop);
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    if (stopped) return;
    buffer += chunk;
    if (buffer.length > 32) return stop();
    if (!buffer.endsWith('\n')) return;
    const line = buffer.trim();
    buffer = '';
    if (!ready && line === 'ready') {
      ready = true;
      clearTimeout(deadline);
    } else if (waiting && (line === '0' || line === '1')) waiting(line === '1');
    else stop();
  });
  return {
    stop,
    async check(): Promise<boolean> {
      // Some Windows policies prohibit Add-Type. The original owner check is
      // also used during startup, after pipe failure and on a stalled helper.
      if (stopped || !ready || waiting) return fallback();
      const current = await new Promise<boolean | undefined>((resolve) => {
        waiting = (result) => {
          clearTimeout(deadline);
          waiting = undefined;
          resolve(result);
        };
        deadline = setTimeout(stop, 750);
        child.stdin.write('?\n');
      });
      return current ?? fallback();
    },
  };
}
