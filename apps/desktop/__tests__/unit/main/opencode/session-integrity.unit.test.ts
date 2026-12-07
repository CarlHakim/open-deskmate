import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { inspectOpenCodeSessionIntegrity } from '@main/opencode/session-integrity';

const fixture = vi.hoisted(() => ({ home: '' }));
vi.mock('electron', () => ({ app: { getPath: () => fixture.home } }));

function writeFixture(relativePath: string, contents = '{}'): string {
  const file = path.join(fixture.home, '.local', 'share', 'opencode', 'storage', relativePath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
  return file;
}

beforeEach(() => {
  fixture.home = fs.mkdtempSync(path.join(os.tmpdir(), 'opendeskmate-integrity-'));
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(fixture.home, { recursive: true, force: true });
});

it('reuses successful validations and still discovers new messages, parts and metadata', () => {
  writeFixture('message/chat/one.json');
  writeFixture('part/one/text.json');
  writeFixture('session/project/chat.json');
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5000);
  const read = vi.spyOn(fs, 'readFileSync');

  expect(inspectOpenCodeSessionIntegrity('chat').healthy).toBe(true);
  expect(read).toHaveBeenCalledTimes(3);
  read.mockClear();
  expect(inspectOpenCodeSessionIntegrity('chat').healthy).toBe(true);
  expect(read).not.toHaveBeenCalled();

  writeFixture('message/chat/two.json', '[]');
  writeFixture('part/one/extra.json', '[]');
  writeFixture('session/other/chat.json', '[]');
  const result = inspectOpenCodeSessionIntegrity('chat');
  expect(result.healthy).toBe(false);
  expect(result.issues).toHaveLength(3);
  expect(read).toHaveBeenCalledTimes(3);
  read.mockClear();
  expect(inspectOpenCodeSessionIntegrity('chat')).toEqual(result);
  expect(read).toHaveBeenCalledTimes(3);
});

it('revalidates in-place edits and replacement files with the original size and mtime', async () => {
  const file = writeFixture('message/chat/one.json');
  const timestamp = new Date('2025-01-01T00:00:00Z');
  fs.utimesSync(file, timestamp, timestamp);
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5000);
  expect(inspectOpenCodeSessionIntegrity('chat').healthy).toBe(true);

  // Allow coarse filesystem change clocks to advance between the fixture writes.
  await new Promise(resolve => setTimeout(resolve, 30));
  fs.writeFileSync(file, '[]');
  fs.utimesSync(file, timestamp, timestamp);
  expect(inspectOpenCodeSessionIntegrity('chat').healthy).toBe(false);

  fs.writeFileSync(file, '{}');
  fs.utimesSync(file, timestamp, timestamp);
  expect(inspectOpenCodeSessionIntegrity('chat').healthy).toBe(true);

  const replacement = writeFixture('replacement.json', '!!');
  fs.utimesSync(replacement, timestamp, timestamp);
  fs.renameSync(replacement, file);
  expect(inspectOpenCodeSessionIntegrity('chat').healthy).toBe(false);
});
