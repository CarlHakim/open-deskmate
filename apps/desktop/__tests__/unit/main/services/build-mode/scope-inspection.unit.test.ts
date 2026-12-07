import { afterEach, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inspectBuildScope } from '../../../../../src/main/services/build-mode/scope-inspection';

let fixture: string | undefined;
afterEach(async () => { if (fixture) await rm(fixture, { recursive: true, force: true }); });
it('reports editable proposals from real local evidence, without sending contents or changing files', async () => {
  fixture = await mkdtemp(path.join(tmpdir(), 'build-scope-'));
  const project = path.join(fixture, 'project');
  await mkdir(project);
  const html = '<html><head></head><body>Private body</body></html>';
  await writeFile(path.join(project, 'index.html'), html);
  await writeFile(path.join(project, 'package.json'), '{"scripts":{"dev":"unused private command"}}');
  const inspected = await inspectBuildScope(fixture, project);
  expect(inspected.inspected).toEqual(['package.json', 'index.html']);
  expect(inspected.suggestions).toEqual(expect.arrayContaining([
    expect.objectContaining({ file: 'index.html', operation: 'update', contains: 'lang=' }),
    expect.objectContaining({ file: 'README.md', operation: 'create' }),
  ]));
  expect(JSON.stringify(inspected)).not.toMatch(/unused private command|Private body/);
  expect(await readFile(path.join(project, 'index.html'), 'utf8')).toBe(html);
  await expect(readFile(path.join(project, 'README.md'))).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(inspectBuildScope(project, fixture)).rejects.toThrow('outside');
});
