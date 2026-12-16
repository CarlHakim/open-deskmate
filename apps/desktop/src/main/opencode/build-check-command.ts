// Used by recovery and the Build renderer. Keep parsing independent of Node and Electron.
function commandArgs(input: unknown): { command?: unknown; workdir?: unknown } {
  return input && typeof input === 'object' ? input : {};
}

export function isRecoveryShellTool(tool: string): boolean {
  return /^(bash|shell|powershell|cmd|terminal)$/.test(tool);
}

export function commandWords(input: unknown): string[] | undefined {
  const command = commandArgs(input).command;
  // Exclude expansion, quoting, command separators, and shell wrappers.
  if (typeof command !== 'string' || command.length > 512 || !/^[ a-zA-Z0-9_@.=:\-/\t]+$/.test(command)) return;
  return command.trim().split(/[ \t]+/);
}

function workspaceArgument(value: string | undefined): boolean {
  return !!value && value.replace(/^\.\//, '').split('/').every(part => /^[\w][\w.-]*$/.test(part));
}

export function parseBuildPackageCheck(input: unknown) {
  const { command, workdir } = commandArgs(input);
  if (typeof command !== 'string' || command.length > 512 || /[\r\n]/.test(command)) return;
  if (workdir !== undefined && typeof workdir !== 'string') return;
  // Strip the Windows Build shell conventions without accepting extra commands.
  const body = command
    .replace(/^[ \t]*\$env:PATH[ \t]*=[ \t]*"\$env:NODE_BIN_PATH;\$env:PATH"[ \t]*;[ \t]*/i, '')
    .replace(/[ \t]*\|[ \t]*Select-Object[ \t]+-Last[ \t]+[1-9]\d{0,3}[ \t]*$/i, '')
    .replace(/[ \t]+2>&1[ \t]*$/, '');
  const words = commandWords({ command: body });
  if (!words || !/^(?:npm|pnpm|yarn|bun)(?:\.cmd)?$/.test(words[0])) return;
  const manager = words[0].replace(/\.cmd$/, '');
  let script = 1;
  if (manager === 'pnpm' && ['-F', '--filter'].includes(words[script])
    || manager === 'npm' && ['-w', '--workspace'].includes(words[script])) {
    if (!/^(?:@[a-z\d][a-z\d_.-]*\/)?[a-z\d][a-z\d_.-]*$/i.test(words[script + 1] || '')) return;
    script += 2;
  } else if (manager === 'pnpm' && ['-C', '--dir'].includes(words[script])
    || manager === 'npm' && words[script] === '--prefix') {
    if (!workspaceArgument(words[script + 1])) return;
    script += 2;
  }
  if (['run', 'run-script'].includes(words[script])) script++;
  if (!/^(?:test(?::(?:unit|integration|e2e|ci))?|lint|typecheck|type-check|check:types|build)$/.test(words[script] || '')) return;
  if (!words.slice(script + 1).every(arg => ['--', '--run', '--runInBand', '--ci', '--noEmit', '--no-watch'].includes(arg)
    || /^--maxWorkers=[1-9]\d?$/.test(arg)
    || (words[script].startsWith('test') && workspaceArgument(arg) && /\.(?:[cm]?[jt]sx?|py)$/.test(arg)))) return;
  return { words, workdir: workdir || '' };
}
