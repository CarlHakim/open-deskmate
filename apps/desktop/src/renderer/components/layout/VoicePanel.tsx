import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AudioLines, ChevronRight, Cpu, FileText, House, KeyRound, MessageCircle, Mic, RefreshCw, Volume2, X } from 'lucide-react';
import type { VoiceWakeConfig } from '@accomplish/shared';
import { getAccomplish } from '@/lib/accomplish';
import { Button } from '@/components/ui/button';

const tabs = [['Overview', House], ['Wake words', AudioLines], ['Transcription', FileText], ['Talk mode', MessageCircle]] as const;
const field = 'rounded-md border border-input bg-background px-3 py-2 text-sm min-w-0';
const card = 'min-w-0 rounded-xl border border-border bg-card px-4 divide-y divide-border/70';
const row = 'flex flex-wrap items-center justify-between gap-2 py-3';
const hint = 'text-xs text-muted-foreground';
const heading = 'flex items-center gap-2 py-3 font-semibold [&_svg]:text-primary';

function Toggle({label, value, change, note}: {label:string; value?:boolean; change:(v:boolean)=>void; note?:string}) {
  return <div className={row}><div>{label}{note && <p className={hint}>{note}</p>}</div>
    <button type="button" aria-label={label} role="switch" aria-checked={!!value} onClick={() => change(!value)}
      className={'flex h-5 w-9 items-center rounded-full transition-colors ' + (value ? 'bg-primary' : 'bg-muted-foreground/50')}>
      <span className={'size-4 rounded-full bg-white shadow transition-transform ' + (value ? 'translate-x-[18px]' : 'translate-x-0.5')}/>
    </button></div>;
}

function Meter({words, testing, onTesting, disabled}: {words:string[]; testing:boolean; onTesting:(value:boolean)=>void; disabled:boolean}) {
  const api = getAccomplish();
  const wakeTest = words.length > 0;
  const testName = wakeTest ? 'wake-word test' : 'microphone test';
  const [levels,setLevels] = useState<number[]>(Array(44).fill(0));
  const [detected,setDetected] = useState('');
  const [labels,setLabels] = useState<string[]>();
  const [device,setDevice] = useState('');
  const [warning,setWarning] = useState('');
  const [silent,setSilent] = useState(false);
  const signal = useRef(false);
  const [error,setError] = useState('');
  const inTest = useRef(false);
  useEffect(() => {
    if (!testing || !device) return;
    const timer = setTimeout(() => setSilent(!signal.current), 4000);
    return () => clearTimeout(timer);
  }, [testing,device]);
  useEffect(() => {
    const off = api.onVoiceTest(event => {
      if (event.device) setDevice(event.device);
      if (event.warning) setWarning(event.warning);
      if (event.stopped) {
        inTest.current = false;
        onTesting(false);
        setLevels(Array(44).fill(0));
      }
      if (event.error) setError(event.error);
      if (event.keyword) setDetected(event.keyword);
      if (typeof event.level === 'number') {
        if (event.level > 0.002 && !signal.current) {
          signal.current = true;
          setSilent(false);
        }
        setLevels(old => [...old.slice(1),event.level!]);
      }
    });
    return () => {
      off();
      if (inTest.current) void api.stopVoiceTest().catch(() => {});
    };
  },[api,onTesting]);

  async function toggleTest() {
    setError('');
    if (inTest.current) {
      try { await api.stopVoiceTest(); } catch { setError('Could not stop the test. Try again.'); }
      return;
    }
    inTest.current = true;
    signal.current = false;
    setSilent(false);
    setWarning('');
    setDevice('');
    onTesting(true);
    setDetected('');
    setLabels(undefined);
    try { setLabels(await api.startVoiceTest(words)); }
    catch {
      inTest.current = false;
      onTesting(false);
      setError('Could not start the microphone test. Check the default input in Windows Settings → System → Sound. In Privacy & security → Microphone, allow desktop apps to access the microphone.');
    }
  }

  return <section className="space-y-2 rounded-xl border border-primary/60 bg-primary/[0.03] p-4">
    <div className="flex flex-wrap items-center gap-4">
      <button type="button" aria-label={(testing ? 'Stop ' : 'Start ') + testName}
        disabled={disabled && !testing} onClick={toggleTest}
        className={'flex size-11 items-center justify-center rounded-full border border-primary/70 ' +
          (testing && device ? 'bg-primary text-primary-foreground' : 'bg-primary/10 text-primary hover:bg-primary/20')}><Mic/></button>
      <div aria-live="polite"><h3 className="font-semibold">{wakeTest ? 'Wake-word test' : 'Microphone test'}</h3>
        <p className={hint}>{testing ? !labels ? 'Starting…' : warning ? 'Measuring microphone level' : detected ? 'Detected “' + detected + '”' : labels.length ? 'Listening for a wake word' : 'Measuring microphone level' : 'Test stopped'}</p></div>
      <div aria-hidden className="flex h-14 min-w-32 flex-1 items-center justify-center gap-1">
        {levels.map((level,i) => <span key={i} className="w-1 rounded-full bg-primary motion-safe:transition-all" style={{height:3+Math.min(50,Math.sqrt(level)*78), opacity:testing ? 1 : .35}}/>)}
      </div>
      <Button variant="outline" onClick={toggleTest} disabled={disabled && !testing}>{testing ? 'Stop test' : wakeTest ? 'Test wake words' : 'Start test'}</Button>
    </div>
    {testing && device && <p className="break-words text-xs text-primary">Microphone on · {device}</p>}
    {testing && silent && <p role="status" className="text-xs text-warning">No sound detected yet. Speak into the microphone, check mute, or select a different input in Windows Settings → System → Sound and restart the test.</p>}
    {testing && warning && <p className="text-xs text-warning">{warning}</p>}
    <p className={hint}>{!wakeTest ? 'Speak to check the input level. No key required. ' :
      !warning && (testing && labels?.length ? 'Say “' + labels.join('” or “') + '”. ' : 'Wake-word detection requires a Picovoice key and a supported word. ')}
      Test audio cannot start dictation or send prompts. Normal listening settings resume after 60 seconds or when you stop.</p>
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </section>;
}

export function VoicePanel({config, onChange, windows, keySet, onKey, open}: {
  config:VoiceWakeConfig; onChange:(config:VoiceWakeConfig)=>void; windows:boolean; keySet:boolean; onKey:(set:boolean)=>void; open:boolean;
}) {
  const api = getAccomplish();
  const [tab,setTab] = useState('Overview');
  const [choices,setChoices] = useState<string[]>([]);
  const [testing,setTesting] = useState(false);
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState('');
  const [error,setError] = useState('');
  const [adding,setAdding] = useState(false);
  const key = useRef<HTMLInputElement>(null);
  const [phrases,setPhrases] = useState((config.stopPhrases ?? []).join(', '));
  const overview = tab === 'Overview';
  const timeout = config.silenceTimeoutMs ?? 900;
  const local = config.sttEngine !== 'web-speech';
  const words = config.triggers.map(word => word.toLowerCase().replace(/_/g,' '));
  const supported = choices.filter(word => words.includes(word));
  useEffect(() => {
    if (windows) void api.getVoiceKeywords().then(setChoices).catch(() => setError('Unable to load Picovoice wake words.'));
  },[api,windows]);
  useEffect(() => { if (!open) setTesting(false); }, [open]);
  function update(patch: Partial<VoiceWakeConfig>) {
    onChange({...config,...patch});
    setNotice('');
  }
  async function perform(action: () => Promise<void>, message:string) {
    setBusy(true);
    setError('');
    setNotice('');
    try { await action(); setNotice(message); }
    catch { setError('Could not complete the action. Check your voice settings and try again.'); }
    finally { setBusy(false); }
  }
  function apply(saved:VoiceWakeConfig) {
    onChange(saved);
    setPhrases((saved.stopPhrases ?? []).join(', '));
  }
  const save = () => perform(async () => {
    const stopPhrases = phrases.split(/[,\n]+/).map(x => x.trim()).filter(Boolean);
    apply(await api.setVoiceWakeConfig({...config,stopPhrases}));
  }, 'Voice settings saved.');
  const refresh = () => perform(async () => {
    const [saved,status] = await Promise.all([api.getVoiceWakeConfig(),api.getVoiceWakeAccessKeyStatus()]);
    apply(saved);
    onKey(status.accessKeySet);
  }, 'Saved settings reloaded.');
  const toggle = (name:'enabled'|'autoStart'|'earconEnabled'|'autoSubmit'|'talkModeEnabled', label:string, note?:string) =>
    <Toggle label={label} value={config[name]} change={value=>update({[name]:value})} note={note}/>;
  const link = (text:string, target:string) => <button type="button" className="inline-flex items-center gap-1 text-xs font-medium text-primary" onClick={()=>setTab(target)}>{text}<ChevronRight size={14}/></button>;
  return <div className="space-y-4 text-sm">
    <fieldset disabled={busy || testing || !windows} className="rounded-xl border border-primary/30 bg-primary/5 px-4">
      {toggle('enabled','Voice wake','Wake your agent and dictate a prompt hands-free.')}
    </fieldset>
    <nav aria-label="Voice settings" className="flex flex-wrap gap-x-4 border-b border-border">
      {tabs.map(([name,Icon]) => <button key={name} type="button" aria-pressed={tab === name} disabled={testing}
        onClick={() => {setTab(name);setAdding(false);}}
        className={'flex items-center gap-1.5 border-b-2 px-1 py-2 text-xs font-medium hover:text-primary ' +
          (tab === name ? 'border-primary text-primary' : 'border-transparent text-muted-foreground')}>
        <Icon size={15}/>{name}</button>)}
    </nav>
    {!windows && <p>Voice wake requires Windows.</p>}
    {windows && open && (overview || tab === 'Wake words') &&
      <Meter key={tab} words={overview ? [] : supported.length ? supported : ['computer']} testing={testing} onTesting={setTesting} disabled={busy}/>}
    <fieldset disabled={busy || testing || !windows} className="min-w-0 space-y-4">
      <div className={overview ? 'grid gap-4 xl:grid-cols-2' : ''}>
        {(overview || tab === 'Wake words') && <section className={card}>
          <h3 className={heading}><Volume2 size={18}/>Wake words</h3>
          <div className="space-y-2 py-3">
            <div className="flex flex-wrap gap-2">
              {words.map((word,i) => <button type="button" key={i} aria-label={'Remove '+word}
                className={'inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs ' + (choices.includes(word) ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}
                onClick={()=>update({triggers:config.triggers.filter((_,index)=>index!==i)})}>{word}<X size={12}/></button>)}
              {adding ? <select aria-label="Add wake word" className={field} value="" onChange={e=>{
                if(e.target.value) update({triggers:[...config.triggers,e.target.value]});
                setAdding(false);
              }}><option value="">Choose word</option>{choices.filter(word=>!words.includes(word)).map(word=><option key={word}>{word}</option>)}</select> :
              <Button variant="outline" size="sm" disabled={!choices.length || words.length>=32} onClick={()=>setAdding(true)}>+ Add</Button>}
            </div>
            {choices.length>0 && words.some(word=>!choices.includes(word)) && <p className={hint}>Grey words are unsupported by the desktop detector.</p>}
            {!supported.length && <p className={hint}>Desktop wake word defaults to “computer”.</p>}
          </div>
          {toggle('autoStart','Listen on startup')}
          {toggle('earconEnabled','Play wake sound')}
          <div className={row}><span className="flex items-center gap-2"><KeyRound size={15}/>Picovoice key</span>
            <span className={keySet?'text-primary':hint}>{keySet?'Saved':'Not saved'}</span>
            {overview && link('Manage','Wake words')}</div>
          {!overview && <div className="space-y-2 py-3">
            <p className={hint}>Enter your Picovoice Console key to enable keyword detection. Key changes take effect immediately.</p>
            <input ref={key} type="password" autoComplete="off" className={field+' w-full'} placeholder="Picovoice access key" aria-label="Picovoice access key"/>
            <div className="flex gap-2"><Button onClick={()=>{
              const value=key.current?.value.trim();
              if(!value) return setError('Enter your Picovoice access key.');
              void perform(async()=>{await api.setVoiceWakeAccessKey(value);onKey(true);if(key.current)key.current.value='';},'Access key saved.');
            }}>Save access key</Button>
            <Button variant="outline" disabled={!keySet} onClick={()=>void perform(async()=>{await api.clearVoiceWakeAccessKey();onKey(false);if(key.current)key.current.value='';},'Key cleared.')}>Clear key</Button></div>
          </div>}
        </section>}
        {(overview || tab === 'Talk mode') && <section className={card}>
          <h3 className={heading}><MessageCircle size={18}/>Talk mode</h3>
          {toggle('talkModeEnabled','Start dictation on wake')}
          {toggle('autoSubmit','Send automatically',config.autoSubmit?'Sends the prompt when speech ends.':'Review text before sending.')}
          <label className={row}>Insert mode<select className={field} value={config.insertMode ?? 'append'} onChange={e=>update({insertMode:e.target.value==='replace'?'replace':'append'})}>
            <option value="append">Append to prompt</option><option value="replace">Replace prompt</option></select></label>
          <label className={row}>Silence timeout<input type="range" min={400} max={5000} step={1} value={timeout}
            aria-label="Silence timeout" aria-valuetext={timeout+' milliseconds'} className="min-w-20 flex-1 accent-primary"
            onChange={e=>update({silenceTimeoutMs:Number(e.target.value)})}/><span className="w-16 text-right tabular-nums">{timeout/1000} s</span></label>
          {!overview && <label className="grid gap-2 py-3">Stop phrases
            <textarea className={field} value={phrases} onChange={e=>{setPhrases(e.target.value);update({stopPhrases:e.target.value.split(/[,\n]+/).map(x=>x.trim()).filter(Boolean)});}}/>
            <span className={hint}>Separate phrases with commas or new lines. A matching phrase ends listening and is removed from the transcript.</span></label>}
        </section>}
      </div>
      {(overview || tab==='Transcription') && <section className={card}>
        <div className={row}><h3 className="inline-flex items-center gap-2 font-semibold"><Cpu size={18} className="text-primary"/>Transcription</h3>
          {overview ? <><span className={hint}>{local ? 'Local Whisper · '+ (config.whisperLanguage || 'en') + (!config.whisperBinPath || !config.whisperModelPath ? ' · Setup needed' : '') : 'Web Speech · Network'}</span>
            {link('Configure','Transcription')}</> :
            <select className={field} aria-label="Speech-to-text engine" value={config.sttEngine ?? 'whisper'} onChange={e=>update({sttEngine:e.target.value==='whisper'?'whisper':'web-speech'})}>
              <option value="whisper">Local Whisper (whisper.cpp)</option><option value="web-speech">Web Speech (network)</option></select>}
        </div>
        {!overview && (local ? <div className="grid gap-3 py-3">
          <p className={hint}>Use a local whisper.cpp installation and a downloaded model.</p>
          {([['whisperBinPath','Whisper binary path','whisper-cli.exe'],['whisperModelPath','Whisper model path','ggml-base.en.bin'],['whisperLanguage','Language code','en']] as const).map(([name,label,placeholder])=>
            <label key={name} className="grid gap-1">{label}<input className={field} placeholder={placeholder} value={config[name] ?? ''} onChange={e=>update({[name]:e.target.value})}/></label>)}
        </div> : <p className={hint+' py-3'}>Web Speech uses network transcription where supported.</p>)}
      </section>}
    </fieldset>
    <div className="flex flex-wrap items-center justify-end gap-2">
      {error ? <p role="alert" className="mr-auto text-destructive">{error}</p> : <p role="status" className="mr-auto text-xs text-primary">{notice}</p>}
      <Button variant="outline" aria-label="Refresh voice settings" title="Reload saved settings" onClick={refresh} disabled={busy || testing}><RefreshCw/></Button>
      <Button onClick={save} disabled={busy || testing || !windows}>Save changes</Button>
    </div>
  </div>;
}
