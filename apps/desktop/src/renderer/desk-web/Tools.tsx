import { useCallback, useEffect, useRef, useState } from 'react';
import { Plus, RefreshCw, X } from 'lucide-react';
import { Files } from './WebFiles';
import { Preview, Presets, type Preset } from './WebPreview';
import type {
  BuildGitSummary,
  BuildGitConflictFile,
  BuildGitStashEntry,
  BuildGitBackupBranch,
  BuildGitReflogEntry,
  BuildQualityCheckRun,
  BuildWorkspaceBaselineCaptureResult,
  BuildTerminalOutputResponse,
  HarnessLabView,
} from '@accomplish/shared';
import type { WebCall } from './api';
import { webBuildAccess, type WebBuildView } from '@shared/types/desk-web';
import { ToolRequirements } from './ToolAccess';
import { ProjectGit, ProjectChecks, ProjectConsole } from './ProjectTools';
import type { BuildGitMismatchSummary } from '@accomplish/shared';
import './tools.css';

export type StudioCallbacks = {
  studio?: boolean;
  previewSlots?: {
    header: HTMLDivElement | null;
    keyboard: HTMLDivElement | null;
    caption: HTMLSpanElement | null;
  };
  ask?: (text: string) => void;
  onOpenFile?: (path: string) => void;
  hideExplorer?: boolean;
  onExplorer?: (visible: boolean) => void;
  activeFile?: string;
  onEdited?: (name: string) => void;
  changedFiles?: { path: string; status?: string }[];
  onMaximize?: () => void;
  maximized?: boolean;
  attachShot?: (file: File, text: string) => void;
  onRuntime?: (status: string) => void;
  logsOnly?: boolean;
  observe?: (op: string, result: unknown) => void;
};
export type ToolProps = StudioCallbacks & {
  call: WebCall;
  project: string;
  view: WebBuildView;
  lowData: boolean;
  grants: string[];
};
type Fields = Record<string, unknown>;
export type Panel = StudioCallbacks & {
  project: string;
  grants: string[];
  request: <T = unknown>(op: string, input?: Fields) => Promise<T>;
  run: (fn: () => Promise<unknown>) => void;
  can: (...permissions: string[]) => boolean;
  notify: (message: string) => void;
  lowData: boolean;
};
const failure = (e: unknown) =>
  e instanceof Error ? e.message : 'Action unavailable. Refresh to check the latest state.';
const basename = (name: string) => name.split('/').pop();
const saveFile = (name: string, url: string) => {
  const a = document.createElement('a');
  a.download = name;
  a.href = url;
  a.click();
};

function PanelBody({ call, project, view, grants, lowData, ...options }: ToolProps) {
  const observer = useRef(options.observe);
  observer.current = options.observe;
  const latest = useRef(call);
  latest.current = call;
  const [message, notify] = useState('');
  const [error, fail] = useState('');
  const [busy, setBusy] = useState(false);
  const guard = useRef(false);
  const request = useCallback(
    async <T,>(op: string, data: Fields = {}) => {
      const result = await latest.current<T>('tools.' + op, { ...data, project });
      if (['projectChecks', 'projectGit', 'git', 'checks', 'runChecks', 'projectSummary'].includes(op))
        observer.current?.(op, result);
      return result;
    },
    [project]
  );
  const run = useCallback((fn: () => Promise<unknown>) => {
    if (guard.current) return;
    guard.current = true;
    setBusy(true);
    notify('');
    fail('');
    void fn()
      .catch((e) => fail(failure(e)))
      .finally(() => {
        guard.current = false;
        setBusy(false);
      });
  }, []);
  const can = (...keys: string[]) => keys.every((k) => grants.includes(k));
  const panel = { ...options, request, run, notify, can, lowData, project, grants };
  const access = webBuildAccess(grants).find((item) => item.id === view)!;
  const PanelView = {
    files: Files,
    preview: Preview,
    checks: access.mode === 'full' ? Checks : ProjectChecks,
    git: access.mode === 'full' ? Git : ProjectGit,
    terminal: access.mode === 'full' ? Terminal : ProjectConsole,
    lab: Lab,
  }[view];
  return (
    <section
      className={
        'od-tools od-pane-' +
        view +
        (options.studio ? ' od-studio-tool' : '') +
        (options.logsOnly ? ' od-logs-only' : '')
      }
      aria-label="Project tools"
    >
      {error && (
        <div role="alert">
          {error}
          <button onClick={() => fail('')} aria-label="Dismiss">
            <X />
          </button>
        </div>
      )}
      {(message || busy) && <div role="status">{busy ? 'Working…' : message}</div>}
      {access.mode === 'locked' ? <ToolRequirements access={access} /> : <PanelView {...panel} />}
    </section>
  );
}

export function Tools(props: ToolProps) {
  return props.project ? (
    <PanelBody key={JSON.stringify([props.project, props.view, props.grants])} {...props} />
  ) : (
    <p>Choose an authorised Build project first.</p>
  );
}

function Checks({ request, run, notify, can }: Panel) {
  const [latest, setLatest] = useState<BuildQualityCheckRun | null>();
  const [kinds, choose] = useState(['typecheck', 'lint', 'test']);
  const [preset, pick] = useState<Preset>();
  const refresh = async () => setLatest(await request<BuildQualityCheckRun | null>('checks'));
  useEffect(() => {
    run(refresh);
  }, [request]);
  return (
    <>
      <Presets request={request} run={run} can={can} selected={preset} pick={pick} />
      <div className="od-tools-row">
        {['typecheck', 'lint', 'test', 'build', 'runtime-health', ...(can('preview') ? ['preview'] : [])].map(
          (kind) => (
            <label key={kind}>
              <input
                type="checkbox"
                checked={kinds.includes(kind)}
                onChange={(e) => choose(e.target.checked ? [...kinds, kind] : kinds.filter((k) => k !== kind))}
              />{' '}
              {kind}
            </label>
          )
        )}
      </div>
      <small>
        Preview verifies the running Windows project and captures an isolated screenshot. For native desktop
        interactions, use the PC.
      </small>
      <div className="od-tools-row">
        <button
          className="primary"
          disabled={!kinds.length}
          onClick={() =>
            run(async () => {
              if (!confirm('Run ' + kinds.join(', ') + ' on the PC? Project scripts have your PC permissions.'))
                return;
              const result = await request<{ status: string }>('runChecks', {
                kinds,
                preset: preset?.id,
                updatedAt: preset?.updatedAt,
                confirm: 'runChecks',
              });
              await refresh();
              notify('Checks ' + result.status);
            })
          }
        >
          Run checks
        </button>
        <button onClick={() => run(refresh)}>Refresh</button>
      </div>
      {latest === null ? (
        <p>No checks have run in this project.</p>
      ) : (
        latest && (
          <>
            <strong>
              {latest.status} · {new Date(latest.startedAt).toLocaleString()}
            </strong>
            {latest.checks.map((check) => (
              <details key={check.kind} open={check.status === 'failed'}>
                <summary>
                  {check.label} · {check.status}
                </summary>
                <p>{check.summary}</p>
                {check.output && <pre>{check.output}</pre>}
              </details>
            ))}
          </>
        )
      )}
    </>
  );
}

type Checkpoint = BuildWorkspaceBaselineCaptureResult & { title: string };
function Checkpoints({ request, run, can, notify }: Panel) {
  const [points, setPoints] = useState<Checkpoint[]>([]);
  const [review, setReview] = useState<{ id: string; patch: string }>();
  const refresh = async () => setPoints(await request<Checkpoint[]>('checkpoints'));
  useEffect(() => {
    void refresh().catch((e) => notify(failure(e)));
  }, [request]);
  return (
    <details>
      <summary>Build checkpoints · {points.length}</summary>
      <button onClick={() => run(refresh)}>Refresh</button>
      {!points.length && <p>Pending changes from Build tasks appear here.</p>}
      {points.map((c) => (
        <div key={c.baselineId}>
          <strong>{c.title}</strong> · {new Date(c.capturedAt).toLocaleString()}
          <button
            onClick={() =>
              run(async () =>
                setReview({
                  id: c.baselineId,
                  patch: await request<string>('checkpointDiff', { id: c.baselineId }),
                })
              )
            }
          >
            Review
          </button>
          {review?.id === c.baselineId && (
            <>
              <pre>{review.patch || 'No text changes.'}</pre>
              {c.reviewFiles?.length ? <p>Review manually · {c.reviewFiles.join(', ')}</p> : null}
              {can('approve', 'edit') && (
                <div className="od-tools-row">
                  {['approve', 'reject'].map((decision) => (
                    <button
                      key={decision}
                      onClick={() =>
                        run(async () => {
                          if (
                            !confirm(
                              decision === 'approve'
                                ? 'Keep these changes and close this checkpoint?'
                                : 'Undo verified agent edits? Mixed changes stay for manual review.'
                            )
                          )
                            return;
                          const result = await request<{ message: string }>('checkpointResolve', {
                            id: c.baselineId,
                            decision,
                            confirm: decision,
                          });
                          notify(result.message);
                          setReview(undefined);
                          await refresh();
                        })
                      }
                    >
                      {decision === 'approve' ? 'Keep changes' : 'Undo verified edits'}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      ))}
    </details>
  );
}

type DiscardReview = {
  file: string;
  version: string;
  working: string | null;
  staged: string | null;
  committed: string | null;
};
type RestoreReview = {
  name: string;
  version: string;
  target: string;
  files: { file: string; action: string }[];
};

function downloadReview(file: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
  saveFile(file, url);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function Git(panel: Panel) {
  const { request, run, notify, can } = panel;
  const [state, set] = useState<BuildGitSummary>();
  const [sync, setSync] = useState<BuildGitMismatchSummary>();
  const [chosen, select] = useState<string[]>([]);
  const [patch, compare] = useState('');
  const [branch, changeBranch] = useState('');
  const [message, type] = useState('');
  const [body, changeBody] = useState('');
  const [stashes, list] = useState<BuildGitStashEntry[]>([]);
  const [backups, setBackups] = useState<BuildGitBackupBranch[]>();
  const [reflog, setReflog] = useState<BuildGitReflogEntry[]>();
  const [discard, setDiscard] = useState<DiscardReview>();
  const [restore, setRestore] = useState<RestoreReview>();
  const recover = can('edit', 'approve');
  const [conflicts, inspect] = useState<BuildGitConflictFile[]>([]);
  const refresh = async () => {
    const data = await request<BuildGitSummary>('git');
    set(data);
    setSync(undefined);
    setDiscard(undefined);
    setRestore(undefined);
    setBackups(undefined);
    setReflog(undefined);
    select([]);
    compare('');
    inspect([]);
    list([]);
  };
  useEffect(() => {
    run(refresh);
  }, [request]);
  const act = (op: string, label: string, value?: string, proof?: { stashHash?: string; version?: string }) =>
    run(async () => {
      if (
        !confirm(
          label +
            ' on the PC?\n' +
            (value || '') +
            '\n' +
            (state?.branch || '') +
            ' ' +
            (state?.commit || '').slice(0, 9)
        )
      )
        return;
      const result = await request<{ message?: string }>(op, {
        commit: state?.commit ?? '',
        branch: state?.branch ?? '',
        value,
        paths: chosen,
        body,
        confirm: op,
        upstream: sync?.upstream,
        head: sync?.remoteCommits[0]?.hash,
        ...proof,
      }).catch(async (e) => {
        await refresh();
        throw e;
      });
      notify(result.message || 'Done.');
      await refresh();
    });
  const edit = can('edit');
  return (
    <>
      <Checkpoints {...panel} />
      <div className="od-tools-row">
        <strong>{state?.branch || 'Git'}</strong>
        {state?.isRepository && (
          <small>
            {(state.commit || '').slice(0, 8)} · {state.ahead} ahead · {state.behind} behind
          </small>
        )}
        <button aria-label="Refresh Git" onClick={() => run(refresh)}>
          <RefreshCw />
        </button>
      </div>
      {state &&
        (!state.isRepository ? (
          <button disabled={!edit} onClick={() => act('gitInit', 'Initialise repository')}>
            Initialise repository
          </button>
        ) : (
          <>
            <div className="od-tools-row">
              <button onClick={() => run(async () => compare(await request<string>('diff')))}>View diff</button>
              {edit && (
                <>
                  <button onClick={() => act('gitFetch', 'Fetch remote updates')}>Fetch</button>
                  <button onClick={() => act('gitPull', 'Pull remote updates')}>Pull</button>
                  <button
                    disabled={!can('push')}
                    onClick={() => act('gitPush', 'Publish commits to the configured remote')}
                  >
                    Push
                  </button>
                </>
              )}
            </div>
            {patch && <pre>{patch}</pre>}
            <details>
              <summary>Compare branches and merge</summary>
              <div className="od-tools-row">
                <button
                  onClick={() =>
                    run(async () => setSync(await request<BuildGitMismatchSummary>('git', { inspect: true })))
                  }
                >
                  Review upstream
                </button>
                {edit && (
                  <button onClick={() => act('gitBackup', 'Create a local backup branch')}>Back up branch</button>
                )}
              </div>
              {sync && (
                <>
                  {sync.guidance.map((text) => (
                    <p key={text}>{text}</p>
                  ))}
                  <strong>{sync.branch} · Local commits</strong>
                  {sync.localCommits.map((c) => (
                    <p key={c.hash}>
                      {c.shortHash} {c.subject}
                    </p>
                  ))}
                  <strong>{sync.upstream || 'No upstream'} · Incoming commits</strong>
                  {sync.remoteCommits.map((c) => (
                    <p key={c.hash}>
                      {c.shortHash} {c.subject}
                    </p>
                  ))}
                  {edit && sync.canMerge && sync.remoteCommits.length > 0 && (
                    <button
                      onClick={() =>
                        act(
                          'gitMergeUpstream',
                          'Create a backup and merge ' +
                            sync.upstream +
                            ' at ' +
                            sync.remoteCommits[0].shortHash +
                            ' into ' +
                            sync.branch
                        )
                      }
                    >
                      Back up and merge upstream
                    </button>
                  )}
                  {edit && sync.inProgressOperation === 'merge' && (
                    <button
                      onClick={() =>
                        act('gitAbortMerge', 'Abort the merge and discard in-progress conflict resolutions')
                      }
                    >
                      Abort merge
                    </button>
                  )}
                </>
              )}
              <small>Manage remote addresses, rebase or reset branches on the PC.</small>
            </details>
            <details>
              <summary>Backups and recovery</summary>
              <div className="od-tools-row">
                <button
                  onClick={() =>
                    run(async () => {
                      setRestore(undefined);
                      setBackups(await request<BuildGitBackupBranch[]>('gitBackups'));
                    })
                  }
                >
                  List backup branches
                </button>
                <button
                  onClick={() => run(async () => setReflog(await request<BuildGitReflogEntry[]>('gitReflog')))}
                >
                  Recent Git history
                </button>
              </div>
              {backups?.length === 0 && <p>No backup branches in this project.</p>}
              {backups?.map((backup) => (
                <article key={backup.name}>
                  <strong>
                    {backup.name} · {backup.shortCommit}
                  </strong>
                  <p>{backup.subject}</p>
                  {backup.createdAt && <small>{new Date(backup.createdAt).toLocaleString()}</small>}
                  {recover && (
                    <button
                      disabled={state.files.length > 0 || !state.commit}
                      onClick={() =>
                        run(async () => {
                          setRestore(undefined);
                          setRestore(
                            await request<RestoreReview>('gitRestoreReview', {
                              branch: state.branch,
                              commit: state.commit,
                              value: backup.name,
                            })
                          );
                        })
                      }
                    >
                      Review restore
                    </button>
                  )}
                </article>
              ))}
              {state.files.length > 0 && <small>Commit or stash current changes before restoring a backup.</small>}
              {restore && recover && (
                <article>
                  <strong>
                    Restore {state.branch} to {restore.name} · {restore.target.slice(0, 9)}
                  </strong>
                  <p>
                    Git will first back up the current branch. Restoring resets the branch, index and working files
                    to the selected commit.
                  </p>
                  <pre>
                    {restore.files
                      .map(
                        (entry) =>
                          (entry.action === 'D' ? 'Delete' : entry.action === 'A' ? 'Add' : 'Replace') +
                          ' ' +
                          entry.file
                      )
                      .join('\n') || 'No file differences.'}
                  </pre>
                  <button
                    onClick={() =>
                      act(
                        'gitRestoreBackup',
                        'Create a safety backup and reset the current branch to ' + restore.target.slice(0, 9),
                        restore.name,
                        { version: restore.version }
                      )
                    }
                  >
                    Restore backup
                  </button>
                  <button onClick={() => setRestore(undefined)}>Cancel</button>
                </article>
              )}
              {reflog && (
                <>
                  <h4>Recent reference changes</h4>
                  {!reflog.length && <small>No recent changes.</small>}
                  {reflog.map((entry, i) => (
                    <p key={i}>
                      <strong>
                        {entry.selector} · {entry.shortHash}
                      </strong>{' '}
                      {entry.message}
                      {entry.date && <small>{new Date(entry.date).toLocaleString()}</small>}
                    </p>
                  ))}
                </>
              )}
              {!recover && (
                <small>
                  Discarding, dropping a stash or restoring requires edit and approval access. Use Git on the PC if
                  unavailable.
                </small>
              )}
            </details>
            <div className="od-tools-tree">
              {state.files.map((f) => (
                <label key={f.relativePath}>
                  <input
                    type="checkbox"
                    checked={chosen.includes(f.relativePath)}
                    onChange={(e) => {
                      setDiscard(undefined);
                      select(
                        e.target.checked ? [...chosen, f.relativePath] : chosen.filter((k) => k !== f.relativePath)
                      );
                    }}
                  />
                  {f.relativePath} · {f.status} {f.staged && '· staged'}
                </label>
              ))}
              {!state.files.length && <p>Working tree clean.</p>}
            </div>
            {recover && state.files.length > 0 && (
              <>
                <button
                  disabled={chosen.length !== 1 || !state.commit || state.conflictedCount > 0}
                  onClick={() =>
                    run(async () => {
                      setDiscard(undefined);
                      setDiscard(
                        await request<DiscardReview>('gitDiscardReview', {
                          branch: state.branch,
                          commit: state.commit,
                          value: chosen[0],
                        })
                      );
                    })
                  }
                >
                  Review discard
                </button>
                <small>
                  Select one changed text file. Use Git on the PC for binary files, renames, conflicts or large
                  changes.
                </small>
                {discard && chosen.length === 1 && chosen[0] === discard.file && (
                  <article>
                    <strong>{discard.file}</strong>
                    <p>
                      {discard.committed === null
                        ? 'Discarding will permanently remove this file.'
                        : 'Discarding will replace both working and staged changes with the committed version.'}
                    </p>
                    <strong>Working file</strong>
                    <pre>{discard.working === null ? 'Absent' : discard.working || 'Empty file'}</pre>
                    {discard.staged !== discard.working && (
                      <>
                        <strong>Staged version</strong>
                        <pre>{discard.staged === null ? 'Absent' : discard.staged || 'Empty file'}</pre>
                      </>
                    )}
                    <strong>After discard</strong>
                    <pre>{discard.committed === null ? 'File removed' : discard.committed || 'Empty file'}</pre>
                    {discard.working !== null && (
                      <button
                        onClick={() => downloadReview(basename(discard.file) + '.working.txt', discard.working!)}
                      >
                        Save working text
                      </button>
                    )}
                    {discard.staged !== null && discard.staged !== discard.working && (
                      <button
                        onClick={() => downloadReview(basename(discard.file) + '.staged.txt', discard.staged!)}
                      >
                        Save staged text
                      </button>
                    )}
                    <button
                      onClick={() =>
                        act(
                          'gitDiscard',
                          discard.committed === null
                            ? 'Permanently remove this file and its staged changes'
                            : 'Discard all staged and working edits to this file',
                          discard.file,
                          { version: discard.version }
                        )
                      }
                    >
                      Discard this file’s changes
                    </button>
                    <button onClick={() => setDiscard(undefined)}>Cancel</button>
                  </article>
                )}
              </>
            )}
            {state.conflictedCount > 0 && (
              <button onClick={() => run(async () => inspect(await request<BuildGitConflictFile[]>('conflicts')))}>
                Review conflicts
              </button>
            )}
            {conflicts.map((c) => (
              <details key={c.relativePath}>
                <summary>{c.relativePath}</summary>
                <pre>{c.contentPreview}</pre>
              </details>
            ))}
            {edit && (
              <>
                <textarea
                  value={message}
                  onChange={(e) => type(e.target.value)}
                  placeholder="Commit message or pull request title"
                  aria-label="Git message"
                />
                <div className="od-tools-row">
                  <button disabled={!chosen.length} onClick={() => act('gitStage', 'Stage selected files')}>
                    Stage selected
                  </button>
                  <button
                    className="primary"
                    disabled={!message || !chosen.length}
                    onClick={() => act('gitCommit', 'Commit selected files', message)}
                  >
                    Commit selected
                  </button>
                  <button disabled={!message} onClick={() => act('gitMerge', 'Complete merge', message)}>
                    Finish merge
                  </button>
                </div>
                <details>
                  <summary>Branches</summary>
                  <div className="od-tools-row">
                    <select
                      aria-label="Existing branch"
                      onChange={(e) => changeBranch(e.target.value)}
                      value={branch}
                    >
                      <option value="">Choose branch</option>
                      {state.branches
                        .filter((b) => !b.remote)
                        .map((b) => (
                          <option key={b.name}>{b.name}</option>
                        ))}
                    </select>
                    <input
                      aria-label="Branch name"
                      value={branch}
                      placeholder="New branch name"
                      onChange={(e) => changeBranch(e.target.value)}
                    />
                    <button disabled={!branch} onClick={() => act('gitCreate', 'Create branch', branch)}>
                      Create
                    </button>
                    <button disabled={!branch} onClick={() => act('gitSwitch', 'Switch branch', branch)}>
                      Switch
                    </button>
                    {state.branches
                      .filter((b) => b.remote)
                      .map((b) => (
                        <button
                          key={b.name}
                          onClick={() => act('gitCheckout', 'Create a local tracking branch from', b.name)}
                        >
                          Check out {b.name}
                        </button>
                      ))}
                  </div>
                </details>
                <details>
                  <summary>Stashed work</summary>
                  <button onClick={() => act('gitStash', 'Stash current changes', message)}>Stash work</button>
                  <button onClick={() => run(async () => list(await request<BuildGitStashEntry[]>('stashes')))}>
                    List stashes
                  </button>
                  {stashes.map((s) => (
                    <p key={s.ref}>
                      {s.message} · {s.hash?.slice(0, 9)}{' '}
                      <button
                        disabled={!s.hash}
                        onClick={() =>
                          act('gitApply', 'Apply this stash and keep it in the list', s.ref, {
                            stashHash: s.hash,
                          })
                        }
                      >
                        Apply {s.ref}
                      </button>
                      {recover && (
                        <button
                          disabled={!s.hash}
                          onClick={() =>
                            act(
                              'gitDropStash',
                              'Permanently drop ' + s.hash?.slice(0, 9) + ' without applying it',
                              s.ref,
                              { stashHash: s.hash }
                            )
                          }
                        >
                          Drop {s.ref}
                        </button>
                      )}
                    </p>
                  ))}
                </details>
                {can('push', 'send') && (
                  <details>
                    <summary>Draft pull request</summary>
                    <textarea
                      aria-label="Pull request description"
                      placeholder="Description"
                      value={body}
                      onChange={(e) => changeBody(e.target.value)}
                    />
                    <button
                      disabled={!message}
                      onClick={() => act('gitPr', 'Create a draft pull request on GitHub', message)}
                    >
                      Publish draft
                    </button>
                  </details>
                )}
              </>
            )}
          </>
        ))}
    </>
  );
}

type ConsoleSession = { id: string; title: string; running: boolean };
function Terminal({ request, run, lowData }: Panel) {
  const [list, setList] = useState<ConsoleSession[]>([]);
  const [id, choose] = useState('');
  const [side, setSide] = useState('');
  const [commands, setCommands] = useState(new Map<string, string>());
  const other = list.find((s) => s.id !== id)?.id;
  const second = side && list.some((s) => s.id === side) && side !== id ? side : '';
  const refresh = useCallback(
    async (next?: string) => {
      const sessions = await request<ConsoleSession[]>('terminals');
      setList(sessions);
      setSide((current) => (sessions.some((s) => s.id === current) ? current : ''));
      setCommands((current) => new Map([...current].filter(([key]) => sessions.some((s) => s.id === key))));
      choose((current) => sessions.find((s) => s.id === (next || current))?.id || sessions[0]?.id || '');
    },
    [request]
  );
  useEffect(() => {
    run(refresh);
  }, [run, refresh]);
  return (
    <>
      <p>Commands run directly on your PC. This list only shows terminals opened by this device in this project.</p>
      <div className="od-tools-row">
        <button
          onClick={() =>
            run(async () => {
              if (
                !confirm(
                  'Open an unrestricted terminal on your PC? Commands can affect files outside this workspace.'
                )
              )
                return;
              const created = await request<{ id: string }>('terminalCreate', { confirm: 'terminalCreate' });
              await refresh(created.id);
            })
          }
        >
          <Plus />
          New terminal
        </button>
        {list.length > 0 && (
          <select
            aria-label="Terminal session"
            value={id}
            onChange={(e) => {
              if (e.target.value === second) setSide(id);
              choose(e.target.value);
            }}
          >
            {list.map((s) => (
              <option value={s.id} key={s.id}>
                {s.title}
                {!s.running && ' (ended)'}
              </option>
            ))}
          </select>
        )}
        <button onClick={() => run(refresh)}>
          <RefreshCw />
          Refresh
        </button>
        {other && (
          <button aria-pressed={!!second} onClick={() => setSide(second ? '' : other)}>
            {second ? 'Single view' : 'Split view'}
          </button>
        )}
        {second && (
          <select aria-label="Second terminal session" value={second} onChange={(e) => setSide(e.target.value)}>
            {list
              .filter((s) => s.id !== id)
              .map((s) => (
                <option value={s.id} key={s.id}>
                  {s.title}
                  {!s.running && ' (ended)'}
                </option>
              ))}
          </select>
        )}
      </div>
      <div className={second ? 'od-tools-consoles' : undefined}>
        {[id, second].filter(Boolean).map((key) => (
          <TerminalPane
            key={key}
            id={key}
            title={list.find((s) => s.id === key)?.title || 'Terminal'}
            request={request}
            run={run}
            lowData={lowData}
            refresh={refresh}
            command={commands.get(key) || ''}
            setCommand={(fn) =>
              setCommands((current) => {
                const next = new Map(current);
                const value = typeof fn === 'string' ? fn : fn(next.get(key) || '');
                if (value) next.set(key, value);
                else next.delete(key);
                return next;
              })
            }
          />
        ))}
      </div>
    </>
  );
}

type TerminalProps = Pick<Panel, 'request' | 'run' | 'lowData'> & {
  id: string;
  title: string;
  refresh: () => Promise<void>;
  command: string;
  setCommand: (value: string | ((current: string) => string)) => void;
};
function TerminalPane({ request, run, lowData, id, title, refresh, command, setCommand }: TerminalProps) {
  const [output, setOutput] = useState('');
  const [status, setStatus] = useState('');
  const [epoch, setEpoch] = useState(0);
  const el = useRef<HTMLPreElement>(null);
  const [dimensions, setDimensions] = useState('');
  const [fit, setFit] = useState(0);
  useEffect(() => {
    const pane = el.current;
    setDimensions('');
    if (!id || !pane) return;
    let closed = false;
    let last = '';
    let timer: ReturnType<typeof setTimeout>;
    const sync = async () => {
      if (closed || !pane.clientWidth || !pane.clientHeight || document.hidden || !navigator.onLine) return;
      const style = getComputedStyle(pane);
      const measurable = document.createElement('canvas').getContext('2d');
      if (measurable) measurable.font = style.fontSize + ' ' + style.fontFamily;
      const width = measurable?.measureText('M').width || 8;
      const cols = Math.max(
        20,
        Math.min(
          400,
          Math.floor((pane.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)) / width)
        )
      );
      const rows = Math.max(
        5,
        Math.min(
          200,
          Math.floor(
            (pane.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) /
              parseFloat(style.lineHeight)
          )
        )
      );
      const label = cols + ' × ' + rows;
      if (last === label || !Number.isInteger(cols) || !Number.isInteger(rows)) return;
      last = label;
      try {
        const result = await request<{ ok: boolean }>('terminalResize', { id, cols, rows });
        if (!closed && last === label) setDimensions(result.ok ? label : 'Terminal ended');
      } catch {
        if (!closed && last === label) setDimensions('Could not resize. Try Fit terminal.');
      }
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void sync(), 350);
    };
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule);
    observer?.observe(pane);
    document.addEventListener('visibilitychange', schedule);
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      closed = true;
      clearTimeout(timer);
      observer?.disconnect();
      document.removeEventListener('visibilitychange', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [id, request, fit]);
  useEffect(() => {
    setOutput('');
    setStatus('');
    if (!id) return;
    let closed = false,
      after = 0,
      timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (!document.hidden && navigator.onLine) {
        try {
          const { entries, nextCursor } = await request<BuildTerminalOutputResponse>('terminalOutput', {
            id,
            after,
          });
          if (closed) return;
          setStatus('');
          if (nextCursor < after) setOutput('');
          after = nextCursor;
          if (entries.length) {
            const tail =
              el.current && el.current.scrollHeight - el.current.clientHeight - el.current.scrollTop < 28;
            const chunk = entries
              .map((e) => e.text)
              .join('')
              .replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*\x07)/g, '');
            setOutput((value) => (value + chunk).slice(-200000));
            if (tail)
              requestAnimationFrame(() => {
                if (!closed && el.current) el.current.scrollTop = el.current.scrollHeight;
              });
          }
        } catch (e) {
          if (!closed) setStatus(failure(e));
        }
      }
      if (!closed) timer = setTimeout(poll, lowData ? 4000 : 1200);
    };
    void poll();
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, [request, id, epoch, lowData]);
  function send(op: string, value: Fields = {}) {
    run(async () => {
      const result = await request<{ ok: boolean }>(op, { id, ...value });
      if (!result.ok) throw Error('This terminal is no longer running. Refresh the session list.');
      if (op === 'terminalRun') setCommand((current) => (current === command ? '' : current));
      if (op === 'terminalClear') setEpoch((n) => n + 1);
    });
  }
  return (
    <section aria-label={title}>
      <strong>{title}</strong>
      {status && <p role="alert">{status}</p>}
      <pre className="od-tools-terminal" ref={el} tabIndex={0}>
        {output}
      </pre>
      <div className="od-tools-row">
        <button onClick={() => setFit((value) => value + 1)}>Fit terminal</button>
        <small>{dimensions || 'Sizing terminal to panel…'}</small>
      </div>
      <form
        className="od-tools-row"
        onSubmit={(e) => {
          e.preventDefault();
          send('terminalRun', { command });
        }}
      >
        <input
          aria-label="Command"
          placeholder="Enter a command"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          autoComplete="off"
          maxLength={8192}
          value={command}
          onChange={(e) => setCommand(e.target.value)}
        />
        <button className="primary" disabled={!command.trim()}>
          Run
        </button>
      </form>
      <div className="od-tools-row">
        {Object.entries({
          Enter: '\r',
          Tab: '\t',
          Esc: '\x1b',
          '←': '\x1b[D',
          '↑': '\x1b[A',
          '↓': '\x1b[B',
          '→': '\x1b[C',
          Backspace: '\x7f',
          Delete: '\x1b[3~',
        }).map(([label, text]) => (
          <button key={label} onClick={() => send('terminalInput', { text })}>
            {label}
          </button>
        ))}
        <button onClick={() => send('terminalStop')}>Interrupt</button>
        <button onClick={() => send('terminalClear')}>Clear</button>
        <button
          onClick={() =>
            run(async () => {
              if (!confirm('Close this terminal and stop its process?')) return;
              await request('terminalClose', { id });
              await refresh();
            })
          }
        >
          Close
        </button>
      </div>
    </section>
  );
}

function Lab({ request, can, run, lowData }: Panel) {
  const [view, setView] = useState<HarnessLabView>();
  const [kind, setKind] = useState('prompt');
  const [value, setValue] = useState('');
  const [playbook, choosePlaybook] = useState<string>();
  const [left, chooseLeft] = useState('');
  const [right, chooseRight] = useState('');
  const [budget, setBudget] = useState(0);
  const [generations, setGenerations] = useState(3);
  const [noGainLimit, setLimit] = useState(2);
  const manage = can('trusted', 'approve');
  const spend = manage && can('increase');
  const records = manage && can('history', 'files');
  const refresh = useCallback(async () => {
    const data = await request<HarnessLabView>('lab');
    setView(data);
    setBudget((previous) => previous || data.defaultTokenLimit);
  }, [request]);
  useEffect(() => {
    run(refresh);
  }, [run, refresh]);
  const series = view?.automation;
  const running = series?.state === 'running' || view?.trials.some((t) => t.state === 'running');
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(
      () => {
        if (!document.hidden && navigator.onLine) run(refresh);
      },
      lowData ? 12000 : 4500
    );
    return () => clearInterval(timer);
  }, [running, lowData, run, refresh]);
  const act = (action: string, data: Fields, question?: string) =>
    run(async () => {
      if (question && !confirm(question)) return;
      const result = await request<HarnessLabView>('labCommand', { ...data, action, confirm: action });
      if (action === 'exportAudit' && result.auditExport) {
        const url = URL.createObjectURL(new Blob([result.auditExport], { type: 'text/plain' }));
        saveFile('harness-lab-audit.txt', url);
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      }
      setView(result);
    });
  const live = view?.trials.find((t) => t.liveAnswer);
  const publication = live?.liveAnswer?.publication;
  useEffect(() => {
    if (!live || !publication || !manage || document.hidden) return;
    const frame = requestAnimationFrame(() => {
      if (!document.hidden)
        void request('labCommand', {
          action: 'answerShown',
          confirm: 'answerShown',
          id: live.id,
          publication,
        }).catch(() => {});
    });
    return () => cancelAnimationFrame(frame);
  }, [manage, publication, live?.id, request]);
  if (!view) return <button onClick={() => run(refresh)}>Load Harness Lab</button>;
  return (
    <>
      <div className="od-tools-row">
        <strong>Harness Lab · {view.enabled ? 'Enabled' : 'Off'}</strong>
        <button onClick={() => run(refresh)}>
          <RefreshCw />
          Refresh
        </button>
        {manage && (
          <button
            onClick={() =>
              act(
                view.enabled ? 'disable' : 'enable',
                {},
                'Change Harness Lab availability for this workspace and agent?'
              )
            }
          >
            {view.enabled ? 'Disable' : 'Enable'}
          </button>
        )}
        {manage && view.canRollback && (
          <button
            onClick={() =>
              act(
                'rollback',
                { generation: view.generation },
                'Restore the previous harness for this workspace and agent?'
              )
            }
          >
            Roll back
          </button>
        )}
        {manage && view.labBaselineId && (
          <button
            onClick={() =>
              act('resetBaseline', { id: view.labBaselineId }, 'Use the workspace version as the next baseline?')
            }
          >
            Reset baseline
          </button>
        )}
        {records && <button onClick={() => act('exportAudit', {})}>Export verified history</button>}
      </div>
      <p>
        {view.model} · Generation {view.generation} {view.rollout}
      </p>
      {!manage && <p>To make changes, enable trusted PC control and approval for this device.</p>}
      {view.liveIssue && <p>{view.liveIssue}</p>}
      {view.diagnosis && <p>{view.diagnosis}</p>}
      {manage && view.enabled && (
        <>
          <label>
            Maximum tokens{' '}
            <input
              type="number"
              min={view.minimumTokenLimit}
              value={budget}
              onChange={(e) => setBudget(Number(e.target.value))}
            />
          </label>
          {!spend && <p>Running experiments requires permission to increase token allowances.</p>}
          <details>
            <summary>Prepare an experiment</summary>
            <div className="od-tools-row">
              <select
                aria-label="Experiment type"
                value={kind}
                onChange={(e) => {
                  const next = e.target.value;
                  setKind(next);
                  choosePlaybook(undefined);
                  setValue(
                    (
                      {
                        delegation: 'scoped-children',
                        settings: '80',
                        layout: 'recent',
                        wording: 'examples',
                        source: view.suggestedSource,
                      } as Record<string, string>
                    )[next] || ''
                  );
                }}
              >
                {[
                  'prompt',
                  'settings',
                  'wording',
                  'layout',
                  'delegation',
                  ...(can('execute') && view.sourceAvailable ? ['source'] : []),
                ].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
              {(kind === 'source' || kind === 'prompt') && (
                <button
                  onClick={() => {
                    choosePlaybook(undefined);
                    setValue(kind === 'source' ? view.suggestedSource : view.suggestedPrompt);
                  }}
                >
                  Use suggestion
                </button>
              )}
              {kind === 'prompt' && records && (
                <button onClick={() => act('listPlaybooks', {})}>Past Build workflows</button>
              )}
            </div>
            {kind === 'prompt' &&
              view.playbooks?.map((p) => (
                <button
                  key={p.digest}
                  onClick={() => {
                    choosePlaybook(p.digest);
                    setValue(p.instructions);
                  }}
                >
                  {p.family || 'Workflow'} · {p.date}
                </button>
              ))}
            {view.discovery?.map(
              (d) =>
                d.kind === kind && (
                  <button
                    key={d.title}
                    onClick={() => {
                      choosePlaybook(undefined);
                      setValue(d.value);
                    }}
                  >
                    {d.title}
                  </button>
                )
            )}
            {kind === 'layout' ? (
              <select aria-label="Result placement" value={value} onChange={(e) => setValue(e.target.value)}>
                <option value="recent">Recent evidence index</option>
                <option value="adjacent">Keep each result beside its call</option>
              </select>
            ) : kind === 'wording' ? (
              <select aria-label="Tool descriptions" value={value} onChange={(e) => setValue(e.target.value)}>
                <option value="examples">Include examples</option>
                <option value="standard">Standard descriptions</option>
              </select>
            ) : kind === 'settings' ? (
              <label>
                Maximum tool output lines
                <input type="number" min={1} max={160} value={value} onChange={(e) => setValue(e.target.value)} />
              </label>
            ) : kind === 'delegation' ? (
              <p>{view.delegationIssue || 'Compare a solo worker with a supervisor and scoped child workers.'}</p>
            ) : (
              <textarea
                rows={7}
                aria-label="Candidate"
                placeholder="Enter the change to test"
                maxLength={64000}
                value={value}
                onChange={(e) => {
                  choosePlaybook(undefined);
                  setValue(e.target.value);
                }}
              />
            )}
            <button
              disabled={
                !value || (kind !== 'source' && budget < view.minimumTokenLimit * (kind === 'delegation' ? 6 : 1))
              }
              onClick={() => act('prepare', { kind, value, tokenLimit: budget, playbookDigest: playbook })}
            >
              Prepare trial
            </button>
          </details>
          {can('execute') && (
            <details>
              <summary>Automated experiments</summary>
              <div className="od-tools-row">
                <label>
                  Generations{' '}
                  <input
                    type="number"
                    min="1"
                    value={generations}
                    onChange={(e) => setGenerations(Number(e.target.value))}
                  />
                </label>
                <label>
                  Stop after this many without gains{' '}
                  <input
                    type="number"
                    min="1"
                    value={noGainLimit}
                    onChange={(e) => setLimit(Number(e.target.value))}
                  />
                </label>
                <button
                  disabled={running || budget < view.minimumTokenLimit}
                  onClick={() => act('prepareSeries', { tokenLimit: budget, generations, noGainLimit })}
                >
                  Prepare series
                </button>
                {spend && (
                  <button
                    onClick={() =>
                      act(
                        'grantSeriesDeployment',
                        { enabled: !view.deploymentGranted },
                        view.deploymentGranted
                          ? 'Disable automatic deployment?'
                          : 'Allow the lab to apply successful candidates automatically in this workspace?'
                      )
                    }
                  >
                    {view.deploymentGranted ? 'Disable automatic deployment' : 'Allow automatic deployment'}
                  </button>
                )}
              </div>
            </details>
          )}
        </>
      )}
      {records && (
        <details>
          <summary>Compare recorded Builds</summary>
          <button onClick={() => act('listRecorded', {})}>Load recorded runs</button>
          {view.recordedRuns && (
            <>
              <button
                onClick={() =>
                  act(
                    'recordBuilds',
                    { enabled: !view.recordingBuilds },
                    'Change Build metrics recording for this workspace and agent?'
                  )
                }
              >
                {view.recordingBuilds ? 'Stop recording' : 'Record Build metrics'}
              </button>
              {view.recordedRuns.length < 2 ? (
                <p>Two recorded tasks are needed to compare results.</p>
              ) : (
                <div className="od-tools-row">
                  {[left, right].map((current, i) => (
                    <select
                      key={i}
                      aria-label={i ? 'Second run' : 'First run'}
                      value={current}
                      onChange={(e) => (i ? chooseRight : chooseLeft)(e.target.value)}
                    >
                      <option value="">Choose a run</option>
                      {view.recordedRuns?.map((t) => (
                        <option key={t.id} value={t.id}>
                          {new Date(t.startedAt).toLocaleString()} · {t.model} · {t.shape}
                        </option>
                      ))}
                    </select>
                  ))}
                  <button
                    disabled={!left || !right || left === right}
                    onClick={() => act('compareRecorded', { left, right })}
                  >
                    Compare
                  </button>
                </div>
              )}
            </>
          )}
          {view.runComparison && (
            <>
              <p>{view.runComparison.matched ? 'Comparable runs' : view.runComparison.reasons.join(' ')}</p>
              {[view.runComparison.left, view.runComparison.right].map((t) => (
                <p key={t.id}>
                  {t.model} · {t.criteriaPassed}/{t.criteriaCount} criteria · {t.totalTokens ?? 'Unknown'} tokens ·{' '}
                  {t.elapsedMs ?? 'Unknown'} ms
                </p>
              ))}
            </>
          )}
        </details>
      )}
      {series && (
        <article>
          <strong>Automation · {series.state}</strong>
          <p>
            {series.reason} {series.spent} of {series.maxTokens} tokens · {series.maxGenerations} generations
          </p>
          {series.steps.map((s, i) => (
            <p key={i}>
              {s.hypothesis} · {s.state}
              {s.applied && ' · Applied'}
            </p>
          ))}
          {spend && can('execute') && ['prepared', 'paused'].includes(series.state) && (
            <button
              onClick={() =>
                act(
                  series.state === 'paused' ? 'resumeSeries' : 'runSeries',
                  { id: series.id, tokenLimit: series.maxTokens },
                  'Run this series with a total limit of ' + series.maxTokens + ' tokens?'
                )
              }
            >
              Run series
            </button>
          )}
          {manage && ['paused', 'running'].includes(series.state) && (
            <button onClick={() => act('cancelSeries', { id: series.id })}>Cancel series</button>
          )}
        </article>
      )}
      {view.trials.map((t) => (
        <article key={t.id}>
          <strong>
            {t.kind} · {t.state}
            {t.digest === view.activeDigest && ' · In use'}
          </strong>
          <p>{t.hypothesis}</p>
          <p>{t.detail}</p>
          <p>
            {t.completedPairs} of {t.plannedPairs} pairs · {t.tokensUsed} of {t.tokenLimit} tokens
          </p>
          <details>
            <summary>Compare results</summary>
            <p>
              Tasks passed {t.baselineTasks} → {t.candidateTasks}. Criteria met {t.baselineCriteria} →{' '}
              {t.candidateCriteria}. Time {t.baselineMs} → {t.candidateMs} ms.
            </p>
            <strong>Baseline</strong>
            <pre>{t.baselineValue}</pre>
            <strong>Candidate</strong>
            <pre>{t.value}</pre>
            {t.resourcePlan && (
              <p>
                At most {t.resourcePlan.maxCalls} calls over {t.resourcePlan.maxMinutes} minutes.
              </p>
            )}
            {t.modelComparison && <p>{t.modelComparison.reason}</p>}
            {t.modelComparison?.models.map((m) => (
              <p key={m.name}>
                {m.name} · Passes {m.baselinePasses} → {m.candidatePasses} · Tokens {m.baselineTokens} →{' '}
                {m.candidateTokens}
              </p>
            ))}
            {t.observations.map((ob, i) => (
              <p key={i}>
                {ob.name} · {ob.baseline} → {ob.candidate}
              </p>
            ))}
          </details>
          {t.liveAnswer && <pre>{t.liveAnswer.text}</pre>}
          {manage &&
            t.completedPairs > 0 &&
            t.evidenceDigest &&
            !t.evidenceExpired &&
            t.evaluatorStatus !== 'grader changed' && (
              <div className="od-tools-row">
                <button onClick={() => act('replay', { id: t.id, digest: t.digest })}>
                  {t.replayed ? 'Repeat score verification' : 'Reproduce scores offline'}
                </button>
                {t.evaluatorStatus === 'current' && (
                  <button onClick={() => act('prepareRepeat', { id: t.id, digest: t.digest })}>
                    Prepare repeat
                  </button>
                )}
                {t.canRetestOnModel && (
                  <button
                    onClick={() =>
                      act('prepareModelComparison', { id: t.id, digest: t.digest, tokenLimit: budget })
                    }
                  >
                    Prepare model comparison
                  </button>
                )}
                {t.state === 'qualified' &&
                  t.evaluatorStatus === 'current' &&
                  t.basisTrialId === view.labBaselineId && (
                    <button
                      onClick={() =>
                        act(
                          'useBaseline',
                          { id: t.id, digest: t.digest },
                          'Set this tested candidate as the next lab baseline?'
                        )
                      }
                    >
                      Use as baseline
                    </button>
                  )}
              </div>
            )}
          {spend && (t.kind !== 'source' || can('execute')) && (t.state === 'prepared' || t.canResume) && (
            <button
              onClick={() =>
                act(
                  t.canResume ? 'resume' : 'run',
                  { id: t.id, tokenLimit: t.tokenLimit },
                  'Run this ' + t.kind + ' trial with a total limit of ' + t.tokenLimit + ' tokens?'
                )
              }
            >
              {t.canResume ? 'Resume' : 'Run trial'}
            </button>
          )}
          {manage && t.state === 'running' && (
            <button onClick={() => act('cancel', { id: t.id })}>Cancel trial</button>
          )}
          {manage && t.state === 'qualified' && t.workspaceEligible && (
            <button
              onClick={() =>
                act(
                  'activate',
                  { id: t.id, digest: t.digest, generation: t.generation },
                  'Apply this tested change to the workspace and agent?'
                )
              }
            >
              Apply tested change
            </button>
          )}
        </article>
      ))}
    </>
  );
}
