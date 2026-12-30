import { statSync } from 'node:fs';

// electron-store parses the entire file even when reading just one key.
// Reuse a single PC-side projection between reads of the same file. Never
// cache device access, responses or changes that have not reached disk.
export function historySnapshot<T>(store: { path: string }, read: (key: string) => T) {
  let saved: { stamp: string; key: string; value: T } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function clear() {
    clearTimeout(timer);
    saved = undefined;
  }
  function get(key = '') {
    let stamp: string;
    try {
      const { dev, ino, size, mtimeNs, ctimeNs } = statSync(store.path, { bigint: true });
      stamp = [dev, ino, size, mtimeNs, ctimeNs].join('/');
    } catch {
      clear();
      return read(key);
    }
    if (saved?.stamp !== stamp || saved.key !== key) {
      clear();
      saved = { stamp, key, value: read(key) };
      timer = setTimeout(clear, 30000);
      timer.unref?.();
    } else timer?.refresh?.();
    return structuredClone(saved.value);
  }
  return { clear, get };
}
