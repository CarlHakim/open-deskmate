import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export type LocationScan = { complete: boolean; matches: { name: string; identity: string }[] };
const excluded = new Set(['.git','.hg','.svn','node_modules','dist','build','coverage','.next','.cache','.pnpm','.venv','target']);
const fingerprint = (value: string) => createHash('sha256').update(value).digest('hex');
export function locationBaseline(scan: LocationScan) {
  return { complete: scan.complete, matches: Object.fromEntries(scan.matches.map(entry => [fingerprint(entry.name),entry.identity])) };
}
export type LocationBaseline = ReturnType<typeof locationBaseline>;

/** A narrowly related spelling is only considered for a verified task write in the intended directory. */
export function nearbyFilename(expected: string, actual: string): boolean {
  if (path.posix.dirname(expected) !== path.posix.dirname(actual)) return false;
  const left = path.posix.parse(expected), right = path.posix.parse(actual);
  if (left.name === right.name) return true;
  if (left.ext !== right.ext || Math.abs(left.name.length - right.name.length) > 1 || left.name.length < 3) return false;
  const [shorter,longer] = left.name.length < right.name.length ? [left.name,right.name] : [right.name,left.name];
  let i = 0;
  while (i < shorter.length && shorter[i] === longer[i]) i++;
  if (shorter.length !== longer.length) return shorter.slice(i) === longer.slice(i+1);
  return shorter.slice(i+1) === longer.slice(i+1) || (shorter[i] === longer[i+1] && shorter[i+1] === longer[i] && shorter.slice(i+2) === longer.slice(i+2));
}

/** Match only declared basenames. Never open sibling contents or traverse a link. */
export async function locateOutputs(root: string, names: Set<string>): Promise<LocationScan> {
  const found: LocationScan = { complete: false, matches: [] };
  const queue = [''];
  let seen = 0;
  const until = performance.now() + 450;
  try {
    for (let index = 0; index < queue.length; index++) {
      const current = queue[index], folder = path.join(root,current);
      if (path.relative(await fs.realpath(folder), folder)) return found;
      for await (const entry of await fs.opendir(folder)) {
        if (++seen > 4000 || found.matches.length >= 128 || performance.now() > until) return found;
        if (entry.isSymbolicLink() || entry.name.startsWith('.') || excluded.has(entry.name)) continue;
        const name = current ? current + '/' + entry.name : entry.name;
        if (entry.isDirectory()) queue.push(name);
        else if (entry.isFile() && names.has(entry.name.toLowerCase())) {
          const stat = await fs.lstat(path.join(root,name), { bigint:true });
          if (stat.isFile() && stat.nlink === 1n) found.matches.push({name, identity:fingerprint([stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join('/'))});
        }
      }
    }
    found.complete = true;
  } catch { /* An incomplete search cannot identify a unique alternative. */ }
  return found;
}

export function changedOutputs(scan: LocationScan, before: LocationBaseline | undefined, target: string, creation: boolean) {
  if (!before?.complete || !scan.complete) return;
  const basename = path.posix.basename(target).toLowerCase();
  const matched = scan.matches.filter(({name,identity}) => {
    if (path.posix.basename(name).toLowerCase() !== basename) return false;
    const old = before.matches[fingerprint(name)];
    return creation ? old === undefined : old !== identity;
  });
  return matched.map(item => item.name);
}
