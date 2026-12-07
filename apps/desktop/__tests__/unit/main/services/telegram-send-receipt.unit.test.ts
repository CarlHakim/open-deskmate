import { expect, it } from 'vitest';
import { markdownWasRejected, telegramSendReceipt } from '../../../../src/main/services/telegram-send-receipt';

it('allows a plain-text fallback only for a confirmed Markdown rejection', async () => {
  const response = Response.json({ ok: false, error_code: 400, description: "Bad Request: can't parse entities" }, { status: 400 });
  const error = await telegramSendReceipt(response).catch(reason => reason);
  expect(markdownWasRejected(error)).toBe(true);
  expect(markdownWasRejected(new Error('timeout after sending'))).toBe(false);
  expect(markdownWasRejected(Object.assign(new Error('too many requests'), { error_code: 429 }))).toBe(false);
  await expect(telegramSendReceipt(new Response(''))).rejects.toThrow('acknowledgment unavailable');
  await expect(telegramSendReceipt(Response.json({ ok: true, result: { message_id: 14 } }))).resolves.toMatchObject({ ok: true });
});
