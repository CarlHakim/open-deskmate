import { useCallback, useEffect, useState } from 'react';
import { preference, remember, type View } from './web-state';
import { webBuildAccess } from '@shared/types/desk-web';

export type Surface = 'overview' | 'files' | 'preview' | 'split';
export type Drawer = Exclude<View, 'files' | 'preview'> | 'logs' | 'changes' | 'problems' | 'activity';
export type Destination = Surface | Drawer;
export type Expanded = 'files' | 'preview' | 'drawer';

export function useMedia(query: string) {
  const [yes, set] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const change = () => set(media.matches);
    change();
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, [query]);
  return yes;
}

export function useDimension(key: string, initial: number, min: number, max: number) {
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const [value, set] = useState(() => clamp(Number(preference(key)) || initial));
  const resize = (n: number) => {
    const next = clamp(Math.round(n));
    set(next);
    remember(key, String(next));
  };
  return { value, resize, min, max };
}

type State = {
  identity: string;
  panel: Surface;
  drawer?: Drawer;
  hidden: boolean;
  expanded?: Expanded;
  requested?: string;
  explorer: boolean;
};
export function useBuildLayout(device: string, project: string, grants: string[], build: boolean) {
  const small = useMedia('(max-width: 760px)');
  const tablet = useMedia('(max-width: 1040px)');
  const landscape = useMedia('(min-width: 640px) and (max-width: 760px) and (orientation: landscape)');
  const identity = JSON.stringify([device, project, grants]);
  const files = grants.includes('files');
  const preview = grants.includes('preview');
  const access = webBuildAccess(grants);
  const permitted = access.filter((t) => t.mode !== 'locked');
  const layoutKey = device + 'studio.';
  const stored = preference(layoutKey + 'view');
  const initial: Surface =
    stored === 'split' && files && preview
      ? 'split'
      : stored === 'preview' && preview
        ? 'preview'
        : stored === 'files' && files
          ? 'files'
          : 'overview';
  const [local, set] = useState<State>();
  const phoneKey = layoutKey + 'phone.' + project;
  const last = small && project ? preference(phoneKey) : '';
  const phonePanel =
    last === 'files' && files
      ? 'files'
      : last === 'preview' && preview
        ? 'preview'
        : last === 'overview'
          ? 'overview'
          : undefined;
  const fresh = (id = project): State => ({
    identity: JSON.stringify([device, id, grants]),
    panel: small ? phonePanel || 'overview' : initial,
    hidden: (small && !phonePanel) || !permitted.length,
    explorer: files && preference(layoutKey + 'tree') !== 'hidden',
  });
  const current = local?.identity === identity ? local : fresh();
  const [compact, density] = useState(() => preference(layoutKey + 'density') === 'compact');
  const modify = (patch: Partial<State>) => set({ ...current, ...patch });
  const open = (dest: Destination, id = project, file?: string) => {
    // A project picker can outlive a permission change.
    if (access.some((t) => t.id === dest && t.mode === 'locked')) return false;
    if (dest === 'split' && (!files || !preview)) return false;
    const prior = id === project ? current : fresh(id);
    const surface = dest === 'files' || dest === 'preview' || dest === 'split' || dest === 'overview';
    const panel = surface ? dest : prior.panel;
    if (surface && !small) remember(layoutKey + 'view', dest);
    if (small) remember(layoutKey + 'phone.' + id, surface && dest !== 'split' ? dest : '');
    set({
      ...prior,
      panel,
      hidden: false,
      expanded: undefined,
      requested: file,
      explorer: dest === 'files' && !file ? true : prior.explorer,
      drawer: surface ? (small ? undefined : prior.drawer) : dest,
    });
    return true;
  };
  const enabled = build && !!project && !!permitted.length;
  const visible = enabled && !current.hidden;
  const hide = useCallback((target = project) => {
    if (small && target) remember(layoutKey + 'phone.' + target, '');
    // A selected chat in another project must open on the phone's chat tab,
    // even if the last visit to that project ended in a tool.
    if (target !== project) return;
    set((prev) =>
      prev?.identity === identity
        ? { ...prev, hidden: true, expanded: undefined }
        : {
            identity,
            panel: 'overview',
            hidden: true,
            explorer: true,
          }
    );
  }, [identity, small, project, layoutKey]);
  // Never bring a different project's file selection or permissions forward.
  useEffect(() => {
    set((old) => {
      if (old?.identity !== identity) return undefined;
      return small && old.expanded ? { ...old, expanded: undefined } : old;
    });
  }, [identity, small]);
  const explorer = (visible: boolean) => {
    remember(layoutKey + 'tree', visible ? 'shown' : 'hidden');
    modify({ explorer: visible });
  };
  const expand = (target?: Expanded) => modify({ expanded: target === current.expanded ? undefined : target });
  const opened = () => {
    const panel = current.panel === 'split' ? 'split' : 'files';
    if (!small) remember(layoutKey + 'view', panel);
    else remember(phoneKey, 'files');
    modify({ panel, requested: undefined, hidden: false });
  };
  const toggleDensity = () => {
    remember(layoutKey + 'density', compact ? 'normal' : 'compact');
    density(!compact);
  };
  const closeDrawer = () => modify({ drawer: undefined, expanded: undefined });
  return {
    ...current,
    small,
    tablet,
    landscape,
    compact,
    toggleDensity,
    visible,
    enabled,
    layoutKey,
    files,
    open,
    hide,
    expand,
    opened,
    closeDrawer,
    showExplorer: explorer,
    target: (small && current.drawer
      ? current.drawer
      : small && !landscape && current.panel === 'split'
        ? 'files'
        : current.panel) as Destination,
  };
}
export type BuildLayout = ReturnType<typeof useBuildLayout>;
