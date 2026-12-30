import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\r/g, '');
const inventory = read('../../../../../docs/plans/opendeskmate-web-inventory.md');

describe('Web parity checklist', () => {
  it('maps every desktop bridge entry and event to its current IPC channel exactly once', () => {
    const source = read('../../../src/preload/index.ts');
    const api = source.split('const accomplishAPI = {')[1].split('\n};\n')[0];
    const keys = [...api.matchAll(/^  ([a-zA-Z_$][\w$]+):/gm)];
    const expected = keys.flatMap(({ index }, i) => {
      const field = api.slice(index, keys[i + 1]?.index);
      const channels = [...field.matchAll(/ipcRenderer\.(?:invoke|send|on)\(\s*'([^']+)'/g)];
      expect(channels.length, keys[i][1]).toBeGreaterThan(0);
      return channels.map((m) => [keys[i][1], m[1]]);
    });
    const recorded = [...inventory.matchAll(/`([\w$]+)` → `([^`]+)`/g)].map((m) => [m[1], m[2]]);
    expect(recorded).toEqual(expected);
    const subscriptions = [...api.matchAll(/ipcRenderer\.on\(/g)].length;
    expect(inventory).toContain(
      keys.length + ' mapped properties including ' + subscriptions + ' event subscriptions'
    );
  });

  it('includes the desktop slash commands and aliases, including overlapping aliases', () => {
    const source = read('../../../src/renderer/lib/app-commands.ts');
    const commands = [...source.matchAll(/^\s+command: '([^']+)',([\s\S]*?)(?=^\s+command: '|$(?![\s\S]))/gm)];
    expect(commands.length).toBeGreaterThan(0);
    for (const [, name, block] of commands) {
      const raw = block.match(/aliases: \[([^\]]*)\]/)?.[1] ?? '';
      const names = [name, ...[...raw.matchAll(/'([^']+)'/g)].map((m) => m[1])];
      expect(inventory).toContain('| ' + names.map((n) => '`/' + n + '`').join(', ') + ' |');
    }
  });

  it('covers the desktop settings sections', () => {
    const settings = read('../../../src/renderer/components/layout/SettingsDialog.tsx');
    for (const name of ['SETTINGS_SECTION_VISUALS', 'SETTINGS_SECTION_SEARCH_KEYWORDS']) {
      const map = settings.split('const ' + name + ':')[1].split('\n};')[0];
      const headings = [...map.matchAll(/^  (?:'([^']+)'|(\w+)):\s+/gm)];
      expect(headings.length).toBeGreaterThan(0);
      for (const [, quoted, bare] of headings)
        expect(inventory.includes('| ' + (quoted || bare) + ' |'), quoted || bare).toBe(true);
    }
  });
});
