import fs from 'node:fs';
import path from 'node:path';
import { setImmediate as yieldToHost } from 'node:timers/promises';
import { projectReviewGrants, type ProjectCheckReport } from '@shared/types/desk-web';
import type { WebContext } from './context';
import { hidden, projectPath, secret, segments } from './project-path';
import { readText } from './tools-files';

const pending = new Set<string>();
const supported = /\.(?:[cm]?[jt]sx?|json|html?|css|scss|md|txt|py|rs|go|java|yaml|yml|vue|svelte|sql|xml|sh)$/i;
const script = /\.[cm]?[jt]sx?$/i;

// No local config, package scripts, plugins or imports are evaluated. A
// limited scan is intentionally separate from the desktop verification ledger.
export async function projectChecks(ctx: WebContext, id: string, root: string): Promise<ProjectCheckReport> {
  function check() {
    ctx.require(...projectReviewGrants);
    if (!ctx.active() || path.relative(root, ctx.project(id).root))
      throw Error('Project access changed. Reopen this project.');
  }
  check();
  if (pending.has(root)) throw Error('Project checks are already running. Try again shortly.');
  pending.add(root);
  try {
    const { parse } = await import('@babel/parser');
    const report: ProjectCheckReport = { checked: 0, parsed: 0, skipped: 0, truncated: false, issues: [] };
    const directories = [''];
    let budget = 4 * 1024 * 1024;
    let entries = 0;
    let tick = Date.now();
    const start = tick;
    scan: while (directories.length) {
      check();
      const parent = directories.shift()!;
      let dir: fs.Dir;
      try {
        dir = fs.opendirSync(parent ? projectPath(root, parent) : root);
      } catch {
        report.skipped++;
        continue;
      }
      try {
        let entry: fs.Dirent | null;
        while ((entry = dir.readSync())) {
          if (
            ++entries > 3500 ||
            report.checked >= 350 ||
            budget <= 0 ||
            report.issues.length >= 60 ||
            Date.now() - start > 6000
          ) {
            report.truncated = true;
            break scan;
          }
          if (Date.now() - tick > 12 || entries % 32 === 0) {
            await yieldToHost();
            check();
            tick = Date.now();
          }
          if (hidden.test(entry.name) || secret.test(entry.name) || entry.isSymbolicLink()) continue;
          const name = parent ? parent + '/' + entry.name : entry.name;
          let text: string;
          try {
            segments(name);
            if (entry.isDirectory()) {
              directories.push(name);
              continue;
            }
            if (!entry.isFile() || !supported.test(name)) continue;
            const size = fs.lstatSync(projectPath(root, name)).size;
            if (size > Math.min(budget, 256 * 1024)) {
              report.skipped++;
              continue;
            }
            text = readText(root, name).text.replace(/^\uFEFF/, '');
            const length = Buffer.byteLength(text);
            if (length > Math.min(budget, 256 * 1024)) {
              report.skipped++;
              continue;
            }
            budget -= length;
          } catch {
            report.skipped++;
            continue;
          }
          report.checked++;
          const conflict = /^<{7}(?: |$)/m.exec(text);
          if (conflict) {
            report.issues.push({
              path: name,
              line: text.slice(0, conflict.index).split('\n').length,
              problem: 'Possible unresolved merge conflict',
            });
            continue;
          }
          if (!script.test(name) && !/\.json$/i.test(name)) continue;
          report.parsed++;
          try {
            if (/\.json$/i.test(name)) {
              // tsconfig and jsconfig allow JSON with comments.
              if (/(?:^|\/)(?:ts|js)config(?:\..*)?\.json$/i.test(name)) {
                report.parsed--;
                continue;
              }
              JSON.parse(text);
            } else {
              parse(text, {
                sourceType: 'unambiguous',
                plugins: [
                  ...(/\.([cm]?ts|tsx)$/i.test(name) ? ['typescript' as const] : []),
                  ...(/\.(?:jsx?|tsx)$/i.test(name) ? ['jsx' as const] : []),
                  'decorators-legacy',
                ],
                attachComment: false,
              });
            }
          } catch (e) {
            const error = e as { loc?: { line?: number }; reasonCode?: string; message?: string };
            const line = error.loc?.line || Number(error.message?.match(/line (\d+)/)?.[1]) || undefined;
            report.issues.push({
              path: name,
              line,
              problem: script.test(name)
                ? 'Parser error' + (error.reasonCode ? ' · ' + error.reasonCode : '')
                : 'Invalid JSON',
            });
          }
        }
      } finally {
        dir.closeSync();
      }
    }
    check();
    return report;
  } finally {
    pending.delete(root);
  }
}
