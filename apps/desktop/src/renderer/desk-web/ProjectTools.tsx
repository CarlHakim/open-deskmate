import { useEffect, useRef, useState } from 'react';
import { CircleCheck, CircleAlert, CircleDashed } from 'lucide-react';
import { type ProjectCheckReport, type ProjectGitReport, type ProjectSummary } from '@shared/types/desk-web';
import type { Panel } from './Tools';

export function ProjectPage({ request, run }: Pick<Panel, 'request' | 'run'>) {
  const [file, select] = useState('index.html');
  const [html, set] = useState('');
  return (
    <details>
      <summary>Preview an HTML file without starting the app</summary>
      <p>
        Use a project path. Scripts, links and external resources are disabled. Start a live preview on the PC for
        interactive apps.
      </p>
      <form
        className="od-tools-row"
        onSubmit={(event) => {
          event.preventDefault();
          const path = file.trim();
          run(async () => {
            set('');
            if (!/\.html?$/i.test(path)) throw Error('Choose an HTML file in this project.');
            const { cleanMarkup } = await import('@/components/chat/rich/preview/markup');
            const { text } = await request<{ text: string }>('read', { path });
            set(cleanMarkup(text));
          });
        }}
      >
        <input
          aria-label="HTML project path"
          autoCapitalize="none"
          spellCheck={false}
          value={file}
          onChange={(event) => {
            select(event.target.value);
            set('');
          }}
        />
        <button type="submit" disabled={!file.trim()}>
          Preview HTML
        </button>
        {html && (
          <button type="button" onClick={() => set('')}>
            Close HTML
          </button>
        )}
      </form>
      {html && (
        <iframe
          title="Offline project preview"
          className="od-static-page"
          sandbox=""
          referrerPolicy="no-referrer"
          srcDoc={html}
        />
      )}
    </details>
  );
}

function issues(report: ProjectCheckReport) {
  return [
    (report.issues.length
      ? report.issues.length + ' issue(s) found'
      : !report.checked
        ? 'No supported files checked'
        : 'No issues found in the files checked') +
      ' · ' +
      report.checked +
      (report.checked === 1 ? ' file scanned · ' : ' files scanned · ') +
      report.parsed +
      ' parsed',
    report.truncated ? 'Partial scan. Reached the file, size, issue or time limit.' : '',
    report.skipped ? report.skipped + ' skipped (large or unreadable).' : '',
    ...report.issues.map((row) => row.path + (row.line ? ' · line ' + row.line : '') + ' — ' + row.problem),
  ].filter(Boolean);
}

function gitLines(report: ProjectGitReport) {
  return [
    report.repository
      ? [report.branch || 'Detached HEAD', report.commit?.slice(0, 8)].filter(Boolean).join(' · ')
      : 'No standalone Git repository in this folder.',
    ...(report.files || []).map((row) => row.status + ' · ' + row.path),
    report.repository && !report.files.length && !report.truncated
      ? 'No unstaged changes found in reviewed files.'
      : '',
    report.truncated ? 'Partial review. Some files could not be checked.' : '',
    report.detail,
  ].filter(Boolean);
}

export function ProjectGit({ request, run }: Panel) {
  const [report, setReport] = useState<ProjectGitReport>();
  const load = () =>
    run(async () => {
      setReport(undefined);
      setReport(await request<ProjectGitReport>('projectGit'));
    });
  useEffect(load, [request]);
  return (
    <>
      <div className="od-tools-row">
        <strong>Git · project review</strong>
        <button onClick={load}>Refresh</button>
      </div>
      <p>Tracked files compared with the staging area. Review staged and new files, commit or push on the PC.</p>
      {report && <pre>{gitLines(report).join('\n')}</pre>}
    </>
  );
}

function ScanRows({ report }: { report: ProjectCheckReport }) {
  const conflicts = report.issues.filter((row) => row.problem.includes('merge conflict')).length;
  return (
    <div className="od-scan-rows">
      {(
        [
          ['Source syntax', report.parsed, report.issues.length - conflicts],
          ['Merge conflicts', report.checked, conflicts],
        ] as const
      ).map(([name, count, found]) => {
        const partial = report.truncated || report.skipped > 0;
        const Icon = found ? CircleAlert : count && !partial ? CircleCheck : CircleDashed;
        return (
          <div key={name} data-result={found ? 'issues' : count && !partial ? 'ok' : 'limited'}>
            <Icon />
            <strong>{name}</strong>
            <span>
              {count} {count === 1 ? 'file' : 'files'}
            </span>
            <b>{found ? found + ' to review' : !count ? 'Not checked' : partial ? 'Partial' : 'Passed'}</b>
          </div>
        );
      })}
    </div>
  );
}

export function ProjectChecks({ request, run }: Panel) {
  const [summary, load] = useState<ProjectSummary>();
  const [report, show] = useState<ProjectCheckReport>();
  const seq = useRef(0);
  const [unavailable, setUnavailable] = useState(false);
  const refresh = async () => {
    const token = ++seq.current;
    try {
      const next = await request<ProjectSummary>('projectSummary');
      if (token === seq.current) {
        load(next);
        setUnavailable(false);
      }
    } catch {
      if (token === seq.current) setUnavailable(true);
    }
  };
  useEffect(() => {
    // Loading previous results must not consume the action guard and swallow
    // the first tap on Check project files.
    void refresh();
    return () => {
      seq.current++;
    };
  }, [request]);
  const last = summary?.previous;
  return (
    <>
      <div className="od-scan-header">
        <h3>Project checks</h3>
        <button
          className="primary"
          onClick={() =>
            run(async () => {
              show(undefined);
              show(await request<ProjectCheckReport>('projectChecks'));
              await refresh();
            })
          }
        >
          Check project files
        </button>
      </div>
      {!report && (
        <p>
          Check JavaScript, TypeScript, JSX and JSON syntax and look for merge conflicts. No project code or package
          scripts run.
        </p>
      )}
      {report && <ScanRows report={report} />}
      {report && <pre aria-live="polite">{issues(report).join('\n')}</pre>}
      <h3>Last checks on Windows</h3>
      {unavailable && <p>Could not refresh the latest checks on Windows.</p>}
      <p>
        {summary?.packageName} {summary?.packageVersion}
      </p>
      {summary &&
        (last ? (
          <>
            <small>
              {new Date(last.startedAt).toLocaleString()} · {last.status}
            </small>
            {last.checks.map((row, index) => (
              <p key={index}>
                {row.kind} · {row.status}
              </p>
            ))}
          </>
        ) : (
          <p>No saved check results for this project.</p>
        ))}
      <small>
        Run the full type check, tests or build on Windows. The file scan does not mark those checks as passed.
      </small>
    </>
  );
}
const help = 'ls [folder] · read file · find text · git status · check · clear';
type Entry = { name: string; folder?: boolean; line?: string };
// Each verb calls an existing scoped read. Never pass the line (or part
// of it) to a command runner, even when this device also has other grants.
export function ProjectConsole({ request, run }: Panel) {
  const [line, edit] = useState('');
  const [output, print] = useState<string[]>([]);
  function submit(raw: string) {
    const command = raw.trim();
    if (!command) return;
    if (command === 'clear') {
      print([]);
      edit('');
      return;
    }
    run(async () => {
      const i = command.indexOf(' ');
      const verb = i < 0 ? command : command.slice(0, i);
      const arg = i < 0 ? '' : command.slice(i + 1).trim();
      let result: string;
      if (verb === 'ls') {
        const rows = await request<Entry[]>('tree', { path: arg === '.' ? '' : arg });
        result =
          rows
            .slice(0, 150)
            .map((file) => file.name + (file.folder ? '/' : ''))
            .join('\n') || 'Empty folder';
        if (rows.length > 150) result += '\nShowing the first 150 entries.';
      } else if ((verb === 'read' || verb === 'cat') && arg) {
        result = (await request<{ text: string }>('read', { path: arg })).text || 'Empty file';
      } else if (verb === 'find' && arg) {
        const rows = await request<Entry[]>('search', { query: arg });
        result = rows.map((row) => row.name + (row.line ? ' · ' + row.line : '')).join('\n') || 'No matches';
      } else if (command === 'git status')
        result = gitLines(await request<ProjectGitReport>('projectGit')).join('\n');
      else if (command === 'check') result = issues(await request<ProjectCheckReport>('projectChecks')).join('\n');
      else result = (command === 'help' ? '' : 'Unsupported command. Use the project tools below.\n') + help;
      print((old) => [
        '› ' +
          command +
          '\n' +
          (result.length > 16000 ? result.slice(0, 16000) + '\nTruncated. Open Files for more.' : result),
        ...old.slice(0, 7),
      ]);
      edit((value) => (value.trim() === command ? '' : value));
    });
  }
  return (
    <>
      <h3>Project console</h3>
      <p>Read-only commands for the selected folder. This is separate from the Windows terminal.</p>
      <div className="od-tools-row">
        {['ls', 'git status', 'check', 'clear'].map((cmd) => (
          <button key={cmd} onClick={() => submit(cmd)}>
            {cmd}
          </button>
        ))}
      </div>
      <form
        className="od-tools-row"
        onSubmit={(e) => {
          e.preventDefault();
          submit(line);
        }}
      >
        <input
          aria-label="Project command"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          autoCapitalize="none"
          maxLength={760}
          placeholder="find button"
          value={line}
          onChange={(e) => edit(e.target.value)}
        />
        <button className="primary" type="submit" disabled={!line.trim()}>
          Run
        </button>
      </form>
      <small>{help}</small>
      <div aria-live="polite">
        {output.map((result, index) => (
          <pre key={index}>{result}</pre>
        ))}
      </div>
    </>
  );
}
