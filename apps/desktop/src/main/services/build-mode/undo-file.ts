import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

function matches(file: string, text: string): boolean {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.nlink !== 1 || stat.size !== Buffer.byteLength(text)) return false;
  return fs.readFileSync(file).equals(Buffer.from(text));
}

function stageDirectory(file: string, checkpoint: string): string {
  const digest = createHash('sha256').update(file).digest('hex').slice(0, 24);
  return path.join(path.dirname(file), '.opendeskmate-undo-' + checkpoint + '-' + digest);
}

export function hasInterruptedUndo(file: string, checkpoint: string): boolean {
  return fs.existsSync(stageDirectory(file, checkpoint));
}

/**
 * Temporarily claim the old directory entry, verify its bytes, then publish the
 * replacement without overwriting an entry that another writer has created.
 * The parked file survives a crash or a conflicting concurrent write.
 */
export function undoVerifiedFile(root: string, file: string, checkpoint: string, before: string | null, after: string | null): boolean {
  const parent = path.dirname(file);
  if (!fs.existsSync(parent) || path.relative(parent, fs.realpathSync(parent))
    || path.relative(root, fs.realpathSync(root))) return false;
  const stage = stageDirectory(file, checkpoint);
  const parked = path.join(stage, 'original');
  const desired = path.join(stage, 'restored');
  let staged = false;
  try {
    if (!fs.existsSync(stage)) fs.mkdirSync(stage, { mode: 0o700 });
    const stageStat = fs.lstatSync(stage);
    if (!stageStat.isDirectory() || stageStat.isSymbolicLink()) return false;
    staged = true;
    // A previous process may have published the replacement immediately
    // before exiting. Its extra hard link proves this entry belongs to us.
    const stagedReplacement = fs.lstatSync(desired, { throwIfNoEntry: false, bigint: true });
    const published = fs.lstatSync(file, { throwIfNoEntry: false, bigint: true });
    if (before !== null && stagedReplacement?.isFile() && published?.isFile()
      && stagedReplacement.dev === published.dev && stagedReplacement.ino === published.ino) {
      if (fs.existsSync(parked) && after !== null && matches(parked, after)) fs.unlinkSync(parked);
      return true;
    }
    if (before !== null && !fs.existsSync(desired)) {
      const current = fs.lstatSync(file, { throwIfNoEntry: false });
      fs.writeFileSync(desired, before, { flag: 'wx', mode: current?.mode ?? 0o600, flush: true });
    }
    if (before !== null && !matches(desired, before)) return false;
    if (after !== null) {
      if (!fs.existsSync(parked)) {
        if (!matches(file, after)) return false;
        fs.renameSync(file, parked);
      }
      if (!matches(parked, after)) return false;
    }
    // link is atomic and exclusive, including on NTFS. A user recreation wins.
    if (before !== null) fs.linkSync(desired, file);
    else if (fs.lstatSync(file, { throwIfNoEntry: false })) return false;
    if (after !== null) fs.unlinkSync(parked);
    return true;
  } catch {
    return false;
  } finally {
    if (staged) {
      // If the original was claimed but publishing failed, put it back only
      // when the destination is free. Keep both versions on a collision.
      if (fs.lstatSync(parked, { throwIfNoEntry: false })) {
        try {
          fs.linkSync(parked, file);
          fs.unlinkSync(parked);
        } catch { /* The competing file and parked original both survive. */ }
      }
      try { fs.unlinkSync(desired); } catch { /* No replacement was prepared. */ }
      try { fs.rmdirSync(stage); } catch { /* A preserved original still needs review. */ }
    }
  }
}
