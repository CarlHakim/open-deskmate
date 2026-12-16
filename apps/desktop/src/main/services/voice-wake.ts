import { app, BrowserWindow, type WebContents } from 'electron';
import { getVoiceWakeConfig } from '../store/voiceWake';
import { getVoiceWakeAccessKey } from '../store/secureStorage';

function fixAsarPath(filePath: string) {
  return app.isPackaged ? filePath.replace('app.asar', 'app.asar.unpacked') : filePath;
}

type Owner = Pick<WebContents, 'send' | 'once' | 'removeListener' | 'isDestroyed'>;
let active: { owner?: Owner; close: () => Promise<void> } | undefined;
let queue = Promise.resolve();

function serialize<T>(action: () => Promise<T>) {
  const next = queue.then(action);
  queue = next.then(() => {}, () => {});
  return next;
}

function broadcast(channel: string, data: object) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.webContents.isDestroyed()) win.webContents.send(channel, data);
  }
}

function computeLevel(frame: Int16Array) {
  let sum = 0;
  for (const sample of frame) sum += sample * sample;
  return Math.min(1, Math.sqrt(sum / (frame.length || 1)) / 32768 * 2.2);
}

export async function voiceKeywords() {
  const { BuiltinKeyword } = await import('@picovoice/porcupine-node');
  return Object.values(BuiltinKeyword) as string[];
}

async function begin(owner?: Owner, words?: string[]) {
  const config = getVoiceWakeConfig();
  if (process.platform !== 'win32' || (!owner && !config.enabled)) return [];
  const { PvRecorder } = await import('@picovoice/pvrecorder-node');
  let detector: import('@picovoice/porcupine-node').Porcupine | undefined;
  let mic: InstanceType<typeof PvRecorder> | undefined;
  const labels: string[] = [];
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let loop: Promise<void> | undefined;
  const finish = () => { if (owner) void endVoiceTest(owner); };
  async function close() {
    stopped = true;
    clearTimeout(timer);
    owner?.removeListener('destroyed', finish);
    owner?.removeListener('did-start-loading', finish);
    try { mic?.stop(); } catch { /* recorder may not have started */ }
    await loop;
    try { mic?.release(); } finally { detector?.release(); }
    if (!owner) broadcast('voicewake:level', {level:0, at:new Date().toISOString()});
  }

  async function prepareDetector() {
    const key = await getVoiceWakeAccessKey() || process.env.PICOVOICE_ACCESS_KEY;
    if (!key && !owner) throw Error('A Picovoice key is required.');
    if (key) {
      const { Porcupine, BuiltinKeyword, getBuiltinKeywordPath } = await import('@picovoice/porcupine-node');
      const requested = (words ?? config.triggers).map(word => word.trim().toLowerCase().replace(/_/g,' '));
      const names = Object.values(BuiltinKeyword).filter(name => requested.includes(name));
      if (!names.length && !owner) names.push(BuiltinKeyword.COMPUTER);
      if (names.length) {
        const paths = names.map(name => fixAsarPath(getBuiltinKeywordPath(name)));
        const model = app.isPackaged ? process.resourcesPath + '/app.asar.unpacked/node_modules/@picovoice/porcupine-node/lib/common/porcupine_params.pv' : undefined;
        detector = new Porcupine(key, paths, paths.map(() => 0.5), model);
        labels.push(...names);
      }
    }
  }

  try {
    // An empty test word list requests raw levels only. Never read credentials for it.
    try {
      if (!owner || words?.length) await prepareDetector();
    } catch (error) {
      if (!owner) throw error;
      if (!owner.isDestroyed()) owner.send('voicewake:test-event', {
        warning: 'Wake-word detection could not start. Check your Picovoice key. The microphone meter still works.',
      });
    }
    if (owner?.isDestroyed()) throw Error('Settings closed');
    const recorder = mic = new PvRecorder(detector?.frameLength ?? 512);
    recorder.start();
    active = {owner, close};
    if (owner) {
      let device = 'Windows default input';
      try { device = recorder.getSelectedDevice() || device; } catch { /* Device name is optional. */ }
      owner.send('voicewake:test-event', {device});
      owner.once('destroyed', finish);
      owner.once('did-start-loading', finish);
      timer = setTimeout(finish, 60000);
    }
    loop = (async () => {
      let last = 0;
      while (!stopped) {
        const frame = await recorder.read();
        if (stopped) break;
        let keyword: string | undefined;
        try {
          keyword = labels[detector?.process(frame) ?? -1];
        } catch (error) {
          if (!owner) throw error;
          detector?.release();
          detector = undefined;
          if (!owner.isDestroyed()) owner.send('voicewake:test-event', {
            warning: 'Wake-word detection stopped. The microphone meter is still running.',
          });
        }
        const now = Date.now();
        const at = new Date(now).toISOString();
        if (owner) {
          // A test never emits the normal dictation trigger, even with auto-submit enabled.
          if (!owner.isDestroyed() && (keyword || now - last >= 65)) {
            owner.send('voicewake:test-event', {level:computeLevel(frame), keyword});
            last = now;
          }
        } else {
          if (now - last >= 120) {
            broadcast('voicewake:level', { level:computeLevel(frame), at });
            last = now;
          }
          if (keyword) broadcast('voicewake:detected', { keyword, at });
        }
      }
    })().catch(() => {
      if (stopped) return;
      if (owner) {
        if (!owner.isDestroyed()) owner.send('voicewake:test-event', {error:'Microphone disconnected.'});
        finish();
      } else {
        broadcast('voicewake:error', {error:'Microphone disconnected.', at:new Date().toISOString()});
        void stopVoiceWakeService();
      }
    });
    return labels;
  } catch (error) {
    await close();
    throw error;
  }
}

async function stop() {
  const session = active;
  active = undefined;
  await session?.close();
}

async function resume() {
  try { await begin(); }
  catch {
    broadcast('voicewake:error', {error:'Check microphone permissions and Picovoice key.', at:new Date().toISOString()});
  }
}

export function startVoiceWakeService() {
  return serialize(async () => { if (!active) await resume(); });
}
export function stopVoiceWakeService() {
  return serialize(stop);
}
export function restartVoiceWakeService() {
  return serialize(async () => {
    if (active?.owner) return;
    await stop();
    await resume();
  });
}

export function startVoiceTest(owner: Owner, words: string[]) {
  return serialize(async () => {
    if (active?.owner || process.platform !== 'win32') throw Error('Voice test unavailable.');
    await stop();
    try { return await begin(owner, words); }
    catch {
      await resume();
      throw Error('Could not open the Windows default microphone.');
    }
  });
}

export function endVoiceTest(owner: Owner) {
  return serialize(async () => {
    if (active?.owner !== owner) return;
    await stop();
    if (!owner.isDestroyed()) owner.send('voicewake:test-event', {stopped:true});
    await resume();
  });
}
