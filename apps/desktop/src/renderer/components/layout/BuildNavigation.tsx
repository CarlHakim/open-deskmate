import { useCallback } from 'react';
import { create } from 'zustand';

// Sidebar owns the shared menus, dialogs and their IPC listeners. Build supplies
// the two mount points, so changing panes never creates a second sidebar.
interface BuildNavigation {
  openAgentMenu?: () => void;
  agent: HTMLDivElement | null;
  model: string;
  footer: HTMLDivElement | null;
  compact: boolean;
}

export const useBuildNavigation = create<BuildNavigation>(() => ({
  agent: null, model: '', footer: null, compact: false,
}));

export function BuildAgentSlot({ model }: { model: string }) {
  const mount = useCallback((agent: HTMLDivElement | null) => {
    if (!agent) return;
    useBuildNavigation.setState({ agent, model });
    return () => {
      if (useBuildNavigation.getState().agent === agent) useBuildNavigation.setState({ agent: null, model: '' });
    };
  }, [model]);
  return <div ref={mount} className="build-agent-slot min-w-0" />;
}

export function BuildFooterSlot({ compact = false }: { compact?: boolean }) {
  const mount = useCallback((footer: HTMLDivElement | null) => {
    if (!footer) return;
    useBuildNavigation.setState({ footer, compact });
    // Top bar changes follow the page render. A stale host must not clear its replacement.
    return () => {
      if (useBuildNavigation.getState().footer === footer) useBuildNavigation.setState({ footer: null });
    };
  }, [compact]);
  return <div ref={mount} className="shrink-0" data-focus-secondary="build-navigation" />;
}
