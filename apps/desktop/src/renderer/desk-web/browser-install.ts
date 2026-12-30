import { useSyncExternalStore } from 'react';

type Offer = Event & { prompt: () => Promise<unknown> };
let offer: Offer | undefined;
const listeners = new Set<() => void>();
function change(next?: Offer) {
  offer = next;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// The browser may offer installation while the owner is still pairing.
// Capture the original event before the lazy settings bundle is loaded.
window.addEventListener('beforeinstallprompt', (event) => {
  if (typeof (event as Offer).prompt !== 'function') return;
  event.preventDefault();
  change(event as Offer);
});
window.addEventListener('appinstalled', () => change());

export function useInstall() {
  const choice = useSyncExternalStore(subscribe, () => offer);
  return choice
    ? async () => {
        if (choice !== offer) return;
        change();
        try {
          await choice.prompt();
        } catch {
          // A dismissed or expired browser offer cannot be reused.
          // The install directions in Settings are always available.
        }
      }
    : undefined;
}
