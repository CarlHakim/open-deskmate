import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { startVoiceTest, endVoiceTest, stopVoiceWakeService } from '@main/services/voice-wake';

const state = vi.hoisted(()=>({send:vi.fn(),key:'test',enabled:true,release:vi.fn()}));
vi.mock('electron',()=>({app:{isPackaged:false}, BrowserWindow:{getAllWindows:()=>[{webContents:{isDestroyed:()=>false,send:state.send}}]}}));
vi.mock('@main/store/voiceWake',()=>({getVoiceWakeConfig:()=>({enabled:state.enabled,triggers:['computer']})}));
vi.mock('@main/store/secureStorage',()=>({getVoiceWakeAccessKey:vi.fn(async()=>state.key)}));
vi.mock('@picovoice/porcupine-node',()=>({
  BuiltinKeyword:{COMPUTER:'computer',HEY_SIRI:'hey siri'},getBuiltinKeywordPath:(s:string)=>s,
  Porcupine:class {
    constructor(key:string){if(key==='invalid') throw Error('Rejected key');}
    frameLength=512; process(){return 0;} release(){}
  }
}));
vi.mock('@picovoice/pvrecorder-node',()=>({PvRecorder:class {
  start(){} stop(){} release(){state.release();}
  getSelectedDevice(){return 'Test input';}
  async read(){await new Promise(resolve=>setTimeout(resolve,5));return new Int16Array([1024]);}
}}));
function owner() {return Object.assign(new EventEmitter(),{send:vi.fn(), isDestroyed:()=>false});}
afterEach(async()=>{await stopVoiceWakeService();vi.unstubAllEnvs();vi.unstubAllGlobals();vi.restoreAllMocks();});

it('isolates test keywords from dictation and restores saved listening',async()=>{
  vi.stubGlobal('process',Object.create(process,{platform:{value:'win32'}}));
  const window=owner();
  expect(await startVoiceTest(window,['hey siri'])).toEqual(['hey siri']);
  await vi.waitFor(()=>expect(window.send).toHaveBeenCalledWith('voicewake:test-event',expect.objectContaining({keyword:'hey siri'})));
  expect(state.send).not.toHaveBeenCalled();
  await endVoiceTest(window);
  await vi.waitFor(()=>expect(state.send).toHaveBeenCalledWith('voicewake:detected',expect.objectContaining({keyword:'computer'})));
});
it('allows a meter without a key and releases the mic when the window closes',async()=>{
  vi.stubGlobal('process',Object.create(process,{platform:{value:'win32'}}));
  vi.stubEnv('PICOVOICE_ACCESS_KEY','');
  state.enabled=false;state.key='';state.release.mockClear();
  const window=owner();
  expect(await startVoiceTest(window,['computer'])).toEqual([]);
  await vi.waitFor(()=>expect(window.send).toHaveBeenCalledWith('voicewake:test-event',expect.objectContaining({level:expect.any(Number)})));
  window.emit('destroyed');
  await vi.waitFor(()=>expect(state.release).toHaveBeenCalledOnce());
});

it('measures microphone levels without reading the Picovoice key',async()=>{
  vi.stubGlobal('process',Object.create(process,{platform:{value:'win32'}}));
  const { getVoiceWakeAccessKey } = await import('@main/store/secureStorage');
  vi.mocked(getVoiceWakeAccessKey).mockClear();
  state.enabled=false;
  state.key='invalid';
  const window=owner();
  expect(await startVoiceTest(window,[])).toEqual([]);
  await vi.waitFor(()=>expect(window.send).toHaveBeenCalledWith('voicewake:test-event',expect.objectContaining({level:expect.any(Number)})));
  await endVoiceTest(window);
  expect(getVoiceWakeAccessKey).not.toHaveBeenCalled();
});

it('keeps the selected microphone live if wake-word initialization fails',async()=>{
  vi.stubGlobal('process',Object.create(process,{platform:{value:'win32'}}));
  state.enabled=false;
  state.key='invalid';
  const window=owner();
  expect(await startVoiceTest(window,['computer'])).toEqual([]);
  expect(window.send).toHaveBeenCalledWith('voicewake:test-event',{warning:expect.stringContaining('Wake-word')});
  expect(window.send).toHaveBeenCalledWith('voicewake:test-event',{device:'Test input'});
  await vi.waitFor(()=>expect(window.send).toHaveBeenCalledWith('voicewake:test-event',expect.objectContaining({level:expect.any(Number)})));
  await endVoiceTest(window);
  expect(window.send).toHaveBeenCalledWith('voicewake:test-event',{stopped:true});
});
