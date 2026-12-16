import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { GATEWAY_CONNECTOR_EXTENSION_CATALOG } from '@accomplish/shared';

const channelNames = new Map<string, string>(
  GATEWAY_CONNECTOR_EXTENSION_CATALOG.map(({ id, name }) => [id, name]),
);

export function chatChannelName(id: string): string | undefined {
  // Messaging intake uses the connector id and the hash of the first event.
  const separator = id.indexOf('_');
  return separator > 0 ? channelNames.get(id.slice(0, separator)) : undefined;
}

type Section = 'pinned' | 'projects' | 'recent';
type Preferences = { pins: string[]; closed: Section[]; includeProjects: boolean };

function loadPreferences(key: string): Preferences {
  try {
    const saved = JSON.parse(window.localStorage.getItem(key) || '{}');
    return {
      pins: Array.isArray(saved.pins) ? saved.pins.filter((id: unknown) => typeof id === 'string') : [],
      closed: Array.isArray(saved.closed) ? saved.closed : [],
      includeProjects: saved.includeProjects === true,
    };
  } catch {
    return { pins: [], closed: [], includeProjects: false };
  }
}

interface RowContext {
  pinnedIds: ReadonlySet<string>;
  togglePin: (taskId: string) => void;
  now: number;
}

export const ChatSidebarContext = createContext<RowContext | null>(null);
export function useChatSidebar() {
  const value = useContext(ChatSidebarContext);
  if (!value) throw new Error('Chat items need a ChatSidebarContext');
  return value;
}

// The sidebar is keyed by agent ID, so a change of agent loads its own preferences
// before rendering any rows. Store only IDs, never titles or chat contents.
export function useChatSidebarPreferences(agentId: string) {
  const key = 'open-deskmate-chat-sidebar:' + agentId;
  const [preferences, setPreferences] = useState(() => loadPreferences(key));
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(preferences));
    } catch {
      /* Leave preferences usable in memory when storage is disabled. */
    }
  }, [key, preferences]);

  const pinnedIds = useMemo(() => new Set(preferences.pins), [preferences.pins]);
  const togglePin = useCallback((taskId: string) => {
    setPreferences((prev) =>
      prev.pins.includes(taskId)
        ? { ...prev, pins: prev.pins.filter((id) => id !== taskId) }
        : { ...prev, pins: [taskId, ...prev.pins], closed: prev.closed.filter((id) => id !== 'pinned') },
    );
  }, []);
  const rows = useMemo(() => ({ pinnedIds, togglePin, now }), [pinnedIds, togglePin, now]);

  function section(id: Section) {
    return {
      expanded: !preferences.closed.includes(id),
      onToggle: () =>
        setPreferences((prev) => ({
          ...prev,
          closed: prev.closed.includes(id) ? prev.closed.filter((item) => item !== id) : [...prev.closed, id],
        })),
    };
  }
  return {
    rows,
    section,
    includeProjects: preferences.includeProjects,
    setIncludeProjects: (includeProjects: boolean) =>
      setPreferences((prev) => ({ ...prev, includeProjects })),
  };
}
