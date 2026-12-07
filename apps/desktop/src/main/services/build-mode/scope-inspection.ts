import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { BuildScopeInspection } from '@accomplish/shared';

const INSPECTION_FILE_LIMIT = 32 * 1024;
const FILES = ['package.json', 'README.md', 'index.html', 'public/index.html', 'src/index.html'];

/** Bounded, local inspection. It never starts the project, executes scripts or calls a model. */
export async function inspectBuildScope(agentRoot: string, workspace: string): Promise<BuildScopeInspection> {
  const root = await realpath(agentRoot);
  const directory = await realpath(workspace);
  const relative = path.relative(root, directory);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new Error('The selected Build workspace is outside the agent folder.');
  }
  const result: BuildScopeInspection = { inspected: [], suggestions: [] };
  const files = new Map<string, string>();
  const missing = new Set<string>();
  for (const file of FILES) {
    const target = path.join(directory, file);
    try {
      if (await realpath(target) !== target) continue;
      const meta = await lstat(target);
      if (!meta.isFile() || meta.size > INSPECTION_FILE_LIMIT) continue;
      const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
      try {
        const opened = await handle.stat();
        if (opened.dev !== meta.dev || opened.ino !== meta.ino || !opened.isFile()) continue;
        const buffer = Buffer.alloc(INSPECTION_FILE_LIMIT + 1);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        if (bytesRead > INSPECTION_FILE_LIMIT || bytesRead !== opened.size) continue;
        files.set(file, buffer.toString('utf8', 0, bytesRead));
        result.inspected.push(file);
      } finally {
        await handle.close();
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') missing.add(file);
      else if (!['EACCES', 'EPERM', 'ELOOP'].includes((error as NodeJS.ErrnoException).code || '')) throw error;
    }
  }
  for (const [file, body] of files) {
    if (!file.endsWith('.html')) continue;
    const markup = body.replace(/<!--[\s\S]*?-->/g, '');
    if (/<html\b/i.test(markup) && !/<html\b[^>]*\slang\s*=/i.test(markup)) {
      result.suggestions.push({ file, operation: 'update',
        change: 'Set the document language in ' + file + ' so assistive technology can pronounce the page correctly.',
        check: 'Confirm the html element declares the language used by the page.', contains: 'lang=' });
    }
    if (/<head\b/i.test(markup) && !/<title\b[^>]*>\s*[^<\s]/i.test(markup)) {
      result.suggestions.push({ file, operation: 'update', change: 'Give ' + file + ' a descriptive browser tab title.',
        check: 'Confirm the document head contains a nonempty title that describes the page.', contains: '<title>' });
    }
  }
  let scripts: Record<string, unknown> = {};
  try { scripts = JSON.parse(files.get('package.json') || '{}').scripts || {}; } catch { /* No reliable command evidence. */ }
  const entry = ['dev', 'start', 'test'].find(name => typeof scripts[name] === 'string' && scripts[name]);
  // Only recommend documenting a real command and never assume an unreadable README is absent.
  const readme = files.get('README.md');
  if (entry && (missing.has('README.md') || (readme !== undefined
      && !new RegExp('\\b(?:npm|pnpm|yarn|bun)\\s+(?:run\\s+)?' + entry + '\\b', 'i').test(readme)))) {
    result.suggestions.push({ file: 'README.md', operation: missing.has('README.md') ? 'create' : 'update',
      change: 'Document how to run this project in README.md using its existing ' + entry + ' script.',
      check: 'Confirm the documented command matches the ' + entry + ' script in package.json.' });
  }
  return result;
}
