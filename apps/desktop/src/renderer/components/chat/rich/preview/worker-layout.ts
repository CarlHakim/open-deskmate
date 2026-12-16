// ELK selects its own message-loop handler when it detects a worker. Our worker
// owns that handler and calls ELK synchronously, so select ELK's in-process
// adapter before it is imported. This worker is disposed after one layout.
Object.defineProperty(globalThis, 'document', { value: null, configurable: true });
Object.defineProperty(globalThis, 'self', { value: globalThis, writable: true, configurable: true });
export {};
