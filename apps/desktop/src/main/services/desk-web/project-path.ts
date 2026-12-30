import fs from 'node:fs';
import path from 'node:path';

export const secret =
  /^(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.ssh|\.git(?:modules)?|\.config|\.aws|\.azure|\.gnupg|\.opendeskmate.*|id_(?:rsa|ed25519)|.*\.(?:pem|pfx|key|p12))$/i;
export const hidden = /^(?:node_modules|\.next|\.venv|\.cache|\.turbo|\.svn|\.hg)$/i;
const reserved = /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[0-9¹²³])(?:\..*)?$/i;

export function segments(value: unknown): string[] {
  if (typeof value !== 'string' || value.length > 720) throw Error('Choose a project path.');
  const parts = value.split('/');
  if (
    parts.length > 50 ||
    parts.some(
      (p) =>
        !p ||
        p.length > 200 ||
        /[\\:<>"|?*\x00-\x1f]|[ .]$/.test(p) ||
        reserved.test(p) ||
        secret.test(p) ||
        hidden.test(p) ||
        /~\d/.test(p) ||
        ['__proto__', 'constructor', 'prototype'].includes(p)
    )
  )
    throw Error('This path is unavailable to Web.');
  return parts;
}

// No lexical-only prefix checks. Walk every existing component, including the root,
// rejecting links, device aliases and hard-linked files even inside the project.
export function projectPath(root: string, value: unknown, create = false): string {
  let current = root;
  const parts = segments(value);
  for (let i = -1; i < parts.length; i++) {
    if (i >= 0) current = path.join(current, parts[i]);
    const entry = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!entry && create && i === parts.length - 1) return current;
    if (
      !entry ||
      entry.isSymbolicLink() ||
      path.relative(current, fs.realpathSync.native(current)) !== '' ||
      !(entry.isDirectory() || (entry.isFile() && entry.nlink === 1 && i === parts.length - 1))
    ) {
      throw Error('Unavailable project path. Links and special files cannot be opened.');
    }
  }
  return current;
}
