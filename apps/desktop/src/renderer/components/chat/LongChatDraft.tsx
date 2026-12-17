import { useRef, useState } from 'react';
import { getAccomplish } from '../../lib/accomplish';

export const CHAT_LIMIT = 8000;

export function LongChatDraft({ text, incognito, attach }: {
  text: string; incognito: boolean; attach: (path: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const current = useRef({ text, incognito });
  current.current = { text, incognito };
  if (text.trim().length <= CHAT_LIMIT) return null;
  return <div role="status" className="text-xs text-muted-foreground">
    This message exceeds 8,000 characters. Shorten it or {incognito ? 'attach a file you already have.' :
      <button type="button" className="text-primary underline" disabled={busy} onClick={async () => {
        setBusy(true);
        setError('');
        try {
          const file = await getAccomplish().stageBuildAnswer(text, 'txt');
          if (current.current.text === text && !current.current.incognito) attach(file);
        } catch { setError('Could not save this draft. Attach a file up to 4 MB or shorten the message.'); }
        finally { setBusy(false); }
      }}>{busy ? 'saving…' : 'save the full message locally and attach it'}</button>}
    {error && <span role="alert"> {error}</span>}
  </div>;
}
