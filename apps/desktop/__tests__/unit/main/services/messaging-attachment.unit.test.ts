import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { receiveAttachment } from '@main/services/messaging-attachment';

const discord = {
  provider: 'discord' as const,
  url: 'https://cdn.discordapp.com/attachments/123/456/sample.txt?sig=ok',
};
const textFile = { mime: 'text/plain', name: '../../exploit.txt' };
const fetchFile = vi.fn();

beforeEach(() => {
  vi.stubGlobal('fetch', fetchFile.mockReset());
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it('limits attachment origins, MIME type and size before downloading', async () => {
  for (const url of [
    'http://cdn.discordapp.com/attachments/1/2/file',
    'https://evil.test/attachments/1/2/file',
    'https://cdn.discordapp.com/elsewhere',
  ]) {
    await expect(receiveAttachment(textFile, { ...discord, url })).rejects.toThrow();
  }
  await expect(receiveAttachment({ ...textFile, size: 3145729 }, discord)).rejects.toThrow();
  await expect(
    receiveAttachment({ name: 'setup.exe', mime: 'application/octet-stream' }, discord),
  ).rejects.toThrow();
  await expect(
    receiveAttachment(textFile, {
      provider: 'telegram',
      token: '123:example',
      getFilePath: async () => '../token.txt',
    }),
  ).rejects.toThrow();
  expect(fetchFile).not.toHaveBeenCalled();
});

it('rejects spoofed binary, invalid UTF-8 and oversized streamed content', async () => {
  for (const body of [Buffer.from('abc\0def'), Buffer.from([255]), Buffer.alloc(3145729, 65)]) {
    fetchFile.mockResolvedValueOnce(new Response(body));
    await expect(receiveAttachment(textFile, discord)).rejects.toThrow();
  }
  fetchFile.mockResolvedValueOnce(new Response('test'));
  await expect(receiveAttachment({ mime: 'image/png' }, discord)).rejects.toThrow();
});

it('uses a generated private path and removes the temporary file after use', async () => {
  fetchFile.mockResolvedValueOnce(new Response('Hello'));
  const attachment = await receiveAttachment(textFile, discord);
  try {
    expect(basename(attachment.path)).toBe('attachment.txt');
    expect(await readFile(attachment.path, 'utf8')).toBe('Hello');
    expect(fetchFile).toHaveBeenCalledWith(
      new URL(discord.url),
      expect.objectContaining({ redirect: 'error' }),
    );
  } finally {
    await attachment.cleanup();
  }
  await expect(readFile(attachment.path)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('resolves Telegram files only through the bot API', async () => {
  fetchFile.mockResolvedValueOnce(new Response(Buffer.from('ffd8ff00', 'hex')));
  const attachment = await receiveAttachment(
    { mime: 'image/jpeg' },
    { provider: 'telegram', getFilePath: async () => 'photos/file_123.jpg', token: '123:example' },
  );
  try {
    expect(basename(attachment.path)).toBe('attachment.jpg');
    expect(fetchFile).toHaveBeenCalledWith(
      new URL('https://api.telegram.org/file/bot123:example/photos/file_123.jpg'),
      expect.objectContaining({ redirect: 'error' }),
    );
  } finally {
    await attachment.cleanup();
  }
});
