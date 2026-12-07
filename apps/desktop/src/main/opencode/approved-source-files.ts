import fs from 'node:fs';
import path from 'node:path';

/** Shared by the desktop process and the bundled request guard. Reads metadata only. */
export function unavailableSourceFiles(workspace: string, files: string[]): string[] {
  const root = fs.realpathSync(workspace);
  return files.filter(file => {
    if (typeof file !== 'string' || /[<>:"|?*\x00-\x1f]/.test(file) || file.split(/[\\/]/).some(part => !part || part === '.' || part === '..')) return true;
    const target = path.join(root, file);
    try { return Boolean(path.relative(target, fs.realpathSync(target))) || !fs.lstatSync(target).isFile(); }
    catch { return true; }
  });
}

export function activeSourcePaths(base: string[], scopeFile: string): string[] {
  const file = path.join(path.dirname(scopeFile), 'approved-source-changes.json');
  if (!fs.existsSync(file)) return base;
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > 64_000) throw new Error('Invalid approved source corrections.');
  const updates: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(updates) || updates.length > 64) throw new Error('Invalid approved source corrections.');
  let selected = [...base];
  for (const update of updates) {
    if (!update || typeof update.path !== 'string' || typeof update.replace !== 'boolean') throw new Error('Invalid approved source correction.');
    if (update.replace) selected = selected.filter(file => path.basename(file).toLowerCase() !== path.basename(update.path).toLowerCase());
    if (!selected.includes(update.path)) selected.push(update.path);
  }
  return selected;
}
