import { EventEmitter } from 'events';
import type { OpenCodeMessage } from '@accomplish/shared';

export interface StreamParserEvents {
  message: [OpenCodeMessage];
  error: [Error];
}

// Maximum buffer size to prevent memory exhaustion (10MB)
const MAX_BUFFER_SIZE = 10 * 1024 * 1024;
const VERBOSE_STREAM_PARSER = process.env.OPENDESKMATE_VERBOSE_STREAM === '1';
const EVENT_HINT_SCAN_CHARS = 256;
const NON_EVENT_CANDIDATE_GUARD_CHARS = 768;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validEnvelope(event: Record<string, unknown>): boolean {
  const part = event.part;
  if (event.type === 'error' && isRecord(event.error) && isRecord(event.error.response)
      && typeof event.error.response.body === 'string' && String(event.error.message).startsWith('Build paused before sending')) {
    try { event.buildNoRequestsDispatched = JSON.parse(event.error.response.body).buildNoRequestsDispatched === true; }
    catch { /* An unknown provider response cannot prove zero spend. */ }
  }
  if (event.type === 'tool_use' && isRecord(part) && typeof part.partID === 'string' && isRecord(part.state)) {
    part.callID = part.id;
    part.id = part.partID;
    if (part.tool === 'shell') part.tool = 'bash';
    if (isRecord(part.state.input) && part.state.input.path && !part.state.input.filePath) part.state.input.filePath = part.state.input.path;
    if (isRecord(part.state.metadata) && isRecord(part.state.metadata.metadata)) {
      part.state.metadata = { ...part.state.metadata, ...part.state.metadata.metadata };
    }
  }
  switch (event.type) {
    case 'step_start': return isRecord(part) && typeof part.sessionID === 'string';
    case 'text': return isRecord(part) && typeof part.text === 'string';
    case 'step_finish': return isRecord(part) && typeof part.reason === 'string' && part.reason.length > 0;
    case 'tool_call': return isRecord(part) && typeof part.tool === 'string' && typeof part.id === 'string' && 'input' in part;
    case 'tool_result': return isRecord(part) && typeof part.toolCallID === 'string'
      && (part.output === undefined || typeof part.output === 'string')
      && (part.isError === undefined || typeof part.isError === 'boolean');
    case 'tool_use': return isRecord(part) && typeof part.tool === 'string' && isRecord(part.state)
      && ['pending', 'running', 'completed', 'error'].includes(String(part.state.status))
      && (part.state.output === undefined || typeof part.state.output === 'string');
    case 'error': return typeof event.error === 'string' || isRecord(event.error);
    default: return true;
  }
}

/**
 * Parses NDJSON (newline-delimited JSON) stream from OpenCode CLI
 */
export class StreamParser extends EventEmitter<StreamParserEvents> {
  private currentJson: string = '';
  private depth = 0;
  private inString = false;
  private escape = false;
  private skippedCount = 0;
  private bytes = 0;
  private previousHighSurrogate = false;
  private lineStart = true;
  private linePrefix = '';
  private discardLine = false;
  private recognizedPrefix = false;
  private ansiPrefix = '';

  constructor(private readonly maxBytes = MAX_BUFFER_SIZE) { super(); }

  /**
   * Feed raw data from stdout
   */
  feed(chunk: string): void {
    const sanitized = this.linePrefix + this.sanitizeChunk(chunk);
    this.linePrefix = '';
    const lastBreak = Math.max(sanitized.lastIndexOf('\n'), sanitized.lastIndexOf('\r'));
    const start = lastBreak + 1;
    if ((lastBreak >= 0 || this.lineStart) && sanitized.length - start < EVENT_HINT_SCAN_CHARS) {
      const tail = sanitized.slice(start);
      if (/^\{[ \t]*(?:"(?:t(?:y(?:p(?:e"?)?)?)?)?[ \t]*)?$/.test(tail)) {
        this.linePrefix = tail;
        this.consumeChunk(sanitized.slice(0, start));
        return;
      }
    }
    this.consumeChunk(sanitized);
  }

  private sanitizeChunk(chunk: string): string {
    const input = this.ansiPrefix + chunk;
    const tail = /\x1B(?:\[[0-9;?]{0,64})?$/.exec(input);
    this.ansiPrefix = tail?.[0] ?? '';
    return (tail ? input.slice(0, tail.index) : input)
      .replace(/\x1B\[[0-9;?]*[a-zA-Z]/g, '')
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  }

  /**
   * Consume a sanitized chunk of data, extracting JSON objects as they complete.
   */
  private consumeChunk(chunk: string): void {
    for (let i = 0; i < chunk.length; i += 1) {
      const char = chunk[i];
      if (this.discardLine) {
        if (char === '\n' || char === '\r') { this.discardLine = false; this.lineStart = true; }
        continue;
      }
      // Supplementary characters split across chunks still consume exactly four UTF-8 bytes.
      const code = chunk.charCodeAt(i);
      const width = code < 128 ? 1 : code < 2048 ? 2 : this.previousHighSurrogate && code >= 0xdc00 && code <= 0xdfff ? 1 : 3;
      this.previousHighSurrogate = code >= 0xd800 && code <= 0xdbff;
      if (this.depth && this.lineStart && char === '{' && /^\{\s*"type"\s*:/.test(chunk.slice(i, i + EVENT_HINT_SCAN_CHARS))) {
        this.emit('error', new Error('Dropped an incomplete event before a new CLI event.'));
        this.resetState();
      }
      this.lineStart = char === '\n' || char === '\r';

      if (this.depth === 0) {
        if (char === '{') {
          this.depth = 1;
          this.inString = false;
          this.escape = false;
          this.currentJson = '{';
          this.bytes = 1;
          this.skippedCount = 0;
        } else {
          this.skippedCount += width;
          if (this.skippedCount > this.maxBytes) {
            this.emit('error', new Error('Stream buffer size exceeded maximum limit'));
            this.skippedCount = 0;
          }
        }
        continue;
      }

      this.bytes += width;
      if (this.bytes > this.maxBytes) {
        this.emit('error', new Error('Stream buffer size exceeded maximum limit'));
        this.resetState();
        this.discardLine = !this.lineStart;
        continue;
      }

      if (this.inString) {
        if (this.escape) {
          this.escape = false;
          if (char === '\n' || char === '\r') {
            continue;
          }
          this.currentJson += char;
          continue;
        }

        if (char === '\\') {
          this.escape = true;
          this.currentJson += char;
          continue;
        }

        if (char === '"') {
          this.inString = false;
          this.currentJson += char;
          continue;
        }

        if (char === '\n' || char === '\r') {
          // Drop raw line breaks inserted by PTY wrapping inside strings.
          continue;
        }

        this.currentJson += char;
        continue;
      }

      if (char === '"') {
        this.inString = true;
        this.currentJson += char;
      } else if (char === '{') {
        this.depth += 1;
        this.currentJson += char;
      } else if (char === '}') {
        this.depth -= 1;
        this.currentJson += char;
        if (this.depth === 0) {
          this.finishJsonObject();
        }
      } else {
        this.currentJson += char;
      }

      // Guard: when PTY emits non-JSON log fragments with braces, we can latch onto
      // them and never reach a valid event boundary. Drop candidates that grow past
      // a threshold without looking like an OpenCode event payload.
      if (
        this.depth > 0 &&
        this.currentJson.length > NON_EVENT_CANDIDATE_GUARD_CHARS && !this.recognizedPrefix
      ) {
        this.recognizedPrefix = this.isLikelyEventEnvelope(this.currentJson);
        if (!this.recognizedPrefix) {
          if (VERBOSE_STREAM_PARSER) console.debug('[StreamParser] Dropping non-event brace candidate');
          this.resetState();
        }
      }
    }
  }

  private finishJsonObject(): void {
    const json = this.currentJson;
    this.resetState();
    this.tryParseJson(json, true);
  }

  private resetState(): void {
    this.currentJson = '';
    this.recognizedPrefix = false;
    this.bytes = 0;
    this.depth = 0;
    this.inString = false;
    this.escape = false;
  }

  private tryParseJson(text: string, emitError: boolean): { ok: boolean; error?: Error } {
    try {
      const parsed = JSON.parse(text) as unknown;

      // OpenCode NDJSON events always contain a top-level string `type`.
      // When --print-logs is enabled, OpenCode logs may include embedded JSON
      // snippets like `time={...}`. Our brace-depth scanner can pick those up,
      // but they are not OpenCodeMessage events. Ignore them silently.
      if (!isRecord(parsed) || typeof parsed.type !== 'string') {
        return { ok: true };
      }

      if (!validEnvelope(parsed)) {
        const error = new Error('Invalid CLI event fields for ' + parsed.type);
        if (emitError) this.emit('error', error);
        return { ok: false, error };
      }
      const message = parsed as unknown as OpenCodeMessage;

      if (VERBOSE_STREAM_PARSER) {
        console.log('[StreamParser] Parsed message type:', message.type);
      }

      this.emit('message', message);
      return { ok: true };
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      // Recovery path: PTY streams can interleave non-JSON text with JSON events.
      // Try extracting event-looking JSON objects from the corrupted payload.
      const recovered = this.tryRecoverCorruptedEventPayload(text);
      if (recovered) {
        return { ok: true };
      }

      // PTY output can contain non-event brace payloads (tool logs, snippets, etc.)
      // that are not OpenCode NDJSON events. Avoid noisy warnings unless the payload
      // looks like an actual OpenCode event envelope.
      if (emitError && this.isLikelyEventEnvelope(text)) {
        this.emit('error', new Error('Failed to parse JSON in a CLI event.'));
      } else if (VERBOSE_STREAM_PARSER) {
        console.debug('[StreamParser] Ignoring non-event JSON parse failure');
      }
      return { ok: false, error };
    }
  }

  private isLikelyEventEnvelope(text: string): boolean {
    const head = text.slice(0, EVENT_HINT_SCAN_CHARS);
    // Typical OpenCode NDJSON starts with {"type":...}
    if (/^\s*\{\s*"type"\s*:/.test(head)) return true;
    // Also catch split/pretty-printed envelopes with type near the start.
    if (head.includes('"type"')) return true;
    return false;
  }

  private tryRecoverCorruptedEventPayload(text: string): boolean {
    if (!text || !text.includes('"type"')) return false;
    const starts = this.findTypeObjectStarts(text);
    let recovered = false;
    let consumed = 0;
    for (const start of starts) {
      if (start < consumed) continue;
      const extracted = this.extractBalancedObject(text, start);
      if (!extracted) continue;
      try {
        const parsed = JSON.parse(extracted) as unknown;
        if (!isRecord(parsed) || typeof parsed.type !== 'string' || !validEnvelope(parsed)) {
          continue;
        }
        const message = parsed as unknown as OpenCodeMessage;
        if (VERBOSE_STREAM_PARSER) {
          console.log('[StreamParser] Recovered message type:', message.type);
        }
        this.emit('message', message);
        consumed = start + extracted.length;
        recovered = true;
      } catch {
        // keep trying other candidates
      }
    }
    return recovered;
  }

  private findTypeObjectStarts(text: string): number[] {
    const starts: number[] = [];
    const re = /\{\s*"type"\s*:/g;
    let match: RegExpExecArray | null = null;
    while ((match = re.exec(text)) !== null) {
      starts.push(match.index);
      if (starts.length >= 8) break; // bounded recovery work
    }
    return starts;
  }

  private extractBalancedObject(text: string, start: number): string | null {
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let i = start; i < text.length; i += 1) {
      const ch = text[i];
      if (inString) {
        if (escape) {
          escape = false;
          continue;
        }
        if (ch === '\\') {
          escape = true;
          continue;
        }
        if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
        continue;
      }
      if (ch === '{') {
        depth += 1;
        continue;
      }
      if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          return text.slice(start, i + 1);
        }
      }
    }
    return null;
  }

  /**
   * Flush any remaining buffer content
   */
  flush(): void {
    this.consumeChunk(this.linePrefix);
    this.linePrefix = '';
    if (this.currentJson.trim()) {
      this.tryParseJson(this.currentJson, true);
    }
    this.resetState();
    this.skippedCount = 0;
  }

  /**
   * Reset the parser
   */
  reset(): void {
    this.resetState();
    this.skippedCount = 0;
    this.previousHighSurrogate = false;
    this.lineStart = true;
    this.linePrefix = '';
    this.discardLine = false;
    this.ansiPrefix = '';
  }
}
