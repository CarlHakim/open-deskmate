import { useEffect } from 'react';

// Only dirty project identities live here. The code editor and file contents
// stay in the lazy Files module, including when a phone switches to chat.
const guards = new WeakMap<string[], { projects: Set<string>; listeners: Set<() => void> }>();

function guardFor(grants: string[]) {
  let guard = guards.get(grants);
  if (!guard) {
    guard = { projects: new Set(), listeners: new Set() };
    guards.set(grants, guard);
  }
  return guard;
}

export function recordEditorDraft(grants: string[], project: string, dirty: boolean) {
  const { projects, listeners } = guardFor(grants);
  if (projects.has(project) === dirty) return;
  if (dirty) projects.add(project);
  else projects.delete(project);
  listeners.forEach((sync) => sync());
}

export function useEditorGuard(grants: string[]) {
  useEffect(() => {
    const { projects, listeners } = guardFor(grants);
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    function sync() {
      if (projects.size) window.addEventListener('beforeunload', warn);
      else window.removeEventListener('beforeunload', warn);
    }
    sync();
    listeners.add(sync);
    return () => {
      listeners.delete(sync);
      window.removeEventListener('beforeunload', warn);
    };
  }, [grants]);
}
