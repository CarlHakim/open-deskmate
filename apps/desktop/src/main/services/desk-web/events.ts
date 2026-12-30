import { EventEmitter } from 'node:events';

// Changes only wake authorised clients. No task contents are stored in the event stream.
const changes = new EventEmitter();
changes.setMaxListeners(0);
let revision = Date.now();
let agentRevision = revision;
let timer: ReturnType<typeof setTimeout> | undefined;
export const currentRevision = () => revision;
export const currentAgentRevision = () => agentRevision;
// Keep the catalog out of the hot path for streamed messages. A reconnect
// sees the latest agent revision even if no browser was connected at save.
export function webAgentsChanged() {
  agentRevision++;
  webChanged();
}
export function webChanged() {
  if (!changes.listenerCount('update') || timer) return;
  timer = setTimeout(() => {
    timer = undefined;
    changes.emit('update', ++revision);
  }, 350);
  timer.unref?.();
}
export function watchWeb(send: (revision: number) => void) {
  changes.on('update', send);
  return () => {
    changes.off('update', send);
  };
}
export function invalidateDevice(id: string) {
  changes.emit('disconnect', id);
}
export function onDeviceClosed(listener: (id: string) => void) {
  changes.on('disconnect', listener);
  return () => {
    changes.off('disconnect', listener);
  };
}
