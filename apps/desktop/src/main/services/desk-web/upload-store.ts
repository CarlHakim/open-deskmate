import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { StoredTask } from '../../store/taskHistory';
import { getBuildUsageStop, isBuildBudgetPause } from '../../../renderer/lib/build-usage-stop';

export const uploadLifetime = 24 * 60 * 60 * 1000;
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/;
const digest = /^[a-f\d]{64}$/;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const nowOrLater = (value: number) => Number.isSafeInteger(value) && value > 0;
const key = (file: string) =>
  process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file);

interface Receipt {
  id: string;
  owner: string;
  expires: number;
  directory: string;
  object: string;
}
interface Entry extends Receipt {
  file: string;
  receiptIdentity: string;
  leaseUntil: number;
  revoked: boolean;
}

export function protectedUploads(tasks: StoredTask[]) {
  const held = new Set<string>();
  for (const task of tasks) {
    if (!task.attachedFiles?.length) continue;
    const inProgress = ['pending', 'queued', 'running', 'waiting_permission'].includes(task.status);
    const paused =
      task.buildMode &&
      task.status !== 'cancelled' &&
      (isBuildBudgetPause(getBuildUsageStop(task)) ||
        task.result?.buildReview?.status === 'pending' ||
        !!task.result?.buildRecoveryReview ||
        !!task.result?.buildNoRequestsDispatched);
    if (inProgress || paused) for (const file of task.attachedFiles) held.add(key(file));
  }
  return held;
}

// Reject redirected components and links before reading, returning or deleting
// an entry. File identity includes the name and revision, so a replacement at
// the same path or an externally modified upload is not ours to unlink.
function identity(file: string, directory: boolean) {
  const stat = fs.lstatSync(file, { bigint: true });
  if (
    stat.isSymbolicLink() ||
    path.relative(file, fs.realpathSync.native(file)) ||
    (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1n)
  )
    throw Error('Unsafe web upload path.');
  return hash(
    [
      path.basename(file),
      stat.dev,
      stat.ino,
      stat.birthtimeNs,
      ...(directory ? [] : [stat.size, stat.mtimeNs, stat.ctimeNs]),
    ].join('\0')
  );
}

function checkedFolder(base: string, leaf: string, create = false) {
  identity(base, true);
  const target = path.join(base, leaf);
  if (create && !fs.existsSync(target)) fs.mkdirSync(target, { mode: 0o700 });
  identity(target, true);
  return target;
}

// The profile holds only opaque receipts. Never enumerate or infer ownership
// from the shared temporary directory, including old pre-receipt uploads.
export class WebUploadStore {
  private entries = new Map<string, Entry>();
  private missing = new Map<string, Receipt & { receiptIdentity: string }>();
  private loaded = false;
  constructor(
    private profile: string,
    private temp: string,
    private pinned: () => Set<string>,
    private now = Date.now
  ) {}

  private receipts(create = false) {
    return checkedFolder(this.profile, 'web-upload-receipts', create);
  }
  private staging(create = false) {
    return checkedFolder(this.temp, 'opendeskmate-web-uploads', create);
  }

  private restore() {
    if (this.loaded) return;
    if (fs.existsSync(path.join(this.profile, 'web-upload-receipts'))) {
      const journal = this.receipts();
      for (const name of fs.readdirSync(journal)) {
        if (!uuid.test(name)) continue;
        try {
          const record = path.join(journal, name);
          const receiptIdentity = identity(record, false);
          if (fs.statSync(record).size > 1024) continue;
          const item: Receipt = JSON.parse(fs.readFileSync(record, 'utf8'));
          if (
            item.id !== name ||
            !nowOrLater(item.expires) ||
            ![item.owner, item.directory, item.object].every((v) => typeof v === 'string' && digest.test(v))
          )
            continue;
          const dir = path.join(this.temp, 'opendeskmate-web-uploads', name);
          if (!fs.existsSync(dir)) {
            this.missing.set(name, { ...item, receiptIdentity });
            continue;
          }
          this.staging();
          if (identity(dir, true) !== item.directory) continue;
          const children = fs.readdirSync(dir);
          if (!children.length) {
            this.missing.set(name, { ...item, receiptIdentity });
            continue;
          }
          // A separate file could have arrived since we wrote the upload.
          // Match only the original object's identity, never an arbitrary child.
          const child = children.find((candidate) => {
            try {
              return identity(path.join(dir, candidate), false) === item.object;
            } catch {
              return false;
            }
          });
          if (!child) continue;
          const file = path.join(dir, child);
          if (identity(file, false) !== item.object) continue;
          this.entries.set(name, { ...item, receiptIdentity, file, leaseUntil: 0, revoked: false });
        } catch {
          /* Leave unknown, changed or inaccessible entries untouched. */
        }
      }
    }
    this.loaded = true;
  }

  private valid(item: Entry) {
    const dir = path.join(this.staging(), item.id);
    return (
      identity(dir, true) === item.directory &&
      path.dirname(item.file) === dir &&
      identity(item.file, false) === item.object &&
      identity(path.join(this.receipts(), item.id), false) === item.receiptIdentity
    );
  }

  save(name: string, data: Buffer, device?: string) {
    if (
      !name ||
      name.length > 150 ||
      name.trim() !== name ||
      /[\\/:<>|"?*\x00-\x1f]|[ .]$/.test(name) ||
      /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[0-9¹²³])(?:\..*)?$/i.test(name)
    )
      throw Error('Choose a simple file name.');
    if (!data.length || data.length > 24 * 1024 * 1024) throw Error('Choose a file up to 24 MiB.');
    this.restore();
    const owner = hash(device ? 'paired:' + device : 'legacy');
    const now = this.now();
    if ([...this.entries.values()].filter((item) => item.owner === owner && item.expires > now).length >= 60) {
      throw Error('Too many recent uploads. Try later.');
    }
    const journal = this.receipts(true);
    const id = randomUUID();
    const dir = path.join(this.staging(true), id);
    fs.mkdirSync(dir, { mode: 0o700 });
    const directory = identity(dir, true);
    const file = path.join(dir, name);
    let object: string | undefined;
    try {
      fs.writeFileSync(file, data, { flag: 'wx', mode: 0o600 });
      object = identity(file, false);
      const item: Receipt = { id, owner, expires: now + uploadLifetime, directory, object };
      const record = path.join(journal, id);
      fs.writeFileSync(record, JSON.stringify(item), { flag: 'wx', mode: 0o600 });
      this.entries.set(id, {
        ...item,
        file,
        receiptIdentity: identity(record, false),
        leaseUntil: 0,
        revoked: false,
      });
      return { id, file };
    } catch (error) {
      try {
        if (identity(dir, true) === directory) {
          if (object && identity(file, false) === object) fs.unlinkSync(file);
          fs.rmdirSync(dir);
        }
      } catch {
        /* Never remove an unexpected item. */
      }
      throw error;
    }
  }

  revoke(device: string) {
    const owner = hash('paired:' + device);
    for (const item of this.entries.values()) if (item.owner === owner) item.revoked = true;
  }

  find(device: string, id: string, referencedFile?: string) {
    try {
      this.restore();
      const item = this.entries.get(id);
      if (!item || item.owner !== hash('paired:' + device) || item.revoked || !this.valid(item)) return;
      if (referencedFile && key(item.file) !== key(referencedFile)) return;
      const now = this.now();
      if (item.expires <= now && !(referencedFile && this.pinned().has(key(item.file)))) return;
      // Bridge the interval between accepting an attachment and the desktop
      // recording a task, including project inspection and handoff.
      item.leaseUntil = now + 15 * 60 * 1000;
      return item.file;
    } catch {
      return;
    }
  }

  cleanup() {
    this.restore();
    const now = this.now();
    for (const [id, item] of this.missing) {
      if (item.expires > now) continue;
      try {
        const record = path.join(this.receipts(), id);
        if (identity(record, false) !== item.receiptIdentity) continue;
        const dir = path.join(this.temp, 'opendeskmate-web-uploads', id);
        if (fs.existsSync(dir)) {
          this.staging();
          if (identity(dir, true) !== item.directory || fs.readdirSync(dir).length !== 0) continue;
          fs.rmdirSync(dir);
        }
        fs.unlinkSync(record);
        this.missing.delete(id);
      } catch {
        /* Leave redirected or inaccessible entries untouched. */
      }
    }
    const expired = [...this.entries.values()].filter((item) => item.expires <= now && item.leaseUntil <= now);
    if (!expired.length) return;
    const held = this.pinned();
    for (const item of expired) {
      if (held.has(key(item.file))) continue;
      try {
        if (!this.valid(item)) continue;
        const dir = path.dirname(item.file);
        fs.unlinkSync(item.file);
        if (identity(dir, true) === item.directory && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
        const record = path.join(this.receipts(), item.id);
        if (identity(record, false) === item.receiptIdentity) fs.unlinkSync(record);
        this.entries.delete(item.id);
      } catch {
        /* Retry locked files at the next cleanup. */
      }
    }
  }
}
