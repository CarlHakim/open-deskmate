/** Telegram and grammY both expose error_code for a confirmed API rejection. */
export function telegramRejection(error: unknown): number | undefined {
  if (!error || typeof error !== 'object' || !('error_code' in error)) return;
  return typeof error.error_code === 'number' ? error.error_code : undefined;
}

export function markdownWasRejected(error: unknown): boolean {
  return telegramRejection(error) === 400 && error instanceof Error &&
    /parse (?:entities|entity)|end of (?:an? )?entity|character .* is reserved|unsupported (?:start |end )?tag/i.test(error.message);
}

export async function telegramSendReceipt(response: Response) {
  const body = await response.json().catch(() => undefined);
  if (response.ok && body?.ok === true && body.result != null) return body;
  if (body?.ok === false && Number.isInteger(body.error_code)) {
    throw Object.assign(new Error('Telegram HTTP ' + body.error_code + ': ' + (body.description || 'Request rejected.')), { error_code: body.error_code });
  }
  throw new Error('Telegram delivery acknowledgment unavailable.');
}
