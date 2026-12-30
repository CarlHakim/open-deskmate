import type { Ref } from 'react';
import {
  Activity,
  ArrowUpRight,
  CircleCheck,
  CircleDashed,
  Clock3,
  Files,
  FolderOpen,
  GitBranch,
  ListChecks,
  LockKeyhole,
  Monitor,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { type Chat, label } from './web-state';
import { type Insights, safeFile } from './build-insights';
import type { Destination } from './build-layout';

export type ProjectActions = {
  data: Insights;
  go: (page: Destination, path?: string) => void;
  access: () => void;
  grants: string[];
  activity: () => void;
};
function ChangedFiles({
  data,
  go,
  grants,
  limit,
}: { limit?: number } & Pick<ProjectActions, 'data' | 'go' | 'grants'>) {
  const rows = data.files.slice(0, limit);
  return (
    <div className="od-path-list">
      {rows.map((f) => (
        <button
          key={f.path}
          disabled={!grants.includes('files') || !safeFile(f.path) || /delet/i.test(f.status || '')}
          onClick={() => go('files', f.path)}
        >
          <Files />
          <span dir="auto">{f.path}</span>
          {f.added !== undefined && (
            <>
              <b>+{f.added}</b>
              <em>−{f.removed}</em>
            </>
          )}
          <small>{f.status}</small>
        </button>
      ))}
      {!rows.length && <p>No edits recorded in this view.</p>}
      {limit && data.files.length > limit && (
        <button onClick={() => go('changes')}>
          All {data.files.length} files <ArrowUpRight />
        </button>
      )}
    </div>
  );
}

export function ProjectOverview(
  props: ProjectActions & { name: string; tasks: Chat[]; online: boolean; select: (task: Chat) => void }
) {
  const { data: d, go, access, grants, name, tasks, select, online } = props;
  const has = (grant: string) => grants.includes(grant);
  const status = d.status || 'Open preview';
  const canGit = d.review || ['trusted', 'files', 'execute'].every(has);
  const canCheck = d.review || ['trusted', 'execute'].every(has);
  return (
    <section className="od-overview" aria-label="Project overview">
      <div className="od-overview-title">
        <div>
          <small>PROJECT OVERVIEW</small>
          <h2>{name}</h2>
        </div>
        <button className="od-icon" onClick={d.refresh} aria-label="Refresh project overview" disabled={!online}>
          <RefreshCw />
        </button>
      </div>
      {d.summary && (
        <div className="od-stack">
          {d.summary.packageName && (
            <span>
              {d.summary.packageName} {d.summary.packageVersion}
            </span>
          )}
          {d.summary.technologies?.map((t) => (
            <span key={t}>{t}</span>
          ))}
        </div>
      )}
      {d.error && <p role="alert">{d.error}</p>}
      <div className="od-project-facts">
        <button onClick={() => go('git')}>
          <GitBranch />
          <span>Git</span>
          <strong>
            {!canGit
              ? 'Locked'
              : d.git?.branch || (d.git?.repository ? 'Detached HEAD' : d.git ? 'No repository' : 'Review changes')}
          </strong>
        </button>
        <button onClick={() => go('checks')}>
          <ListChecks />
          <span>Checks</span>
          <strong>
            {!canCheck
              ? 'Locked'
              : d.checks === 'Checks'
                ? 'View checks'
                : d.checks.replace('Last checks · ', 'Last run · ')}
          </strong>
        </button>
        <button onClick={() => go('preview')}>
          <Monitor />
          <span>Preview</span>
          <strong>{has('preview') ? status : 'Locked'}</strong>
        </button>
      </div>
      <div className="od-overview-lists">
        <div>
          <h3>
            <Clock3 /> Recent files
          </h3>
          <div className="od-path-list">
            {d.recent.slice(0, 6).map((f) => (
              <button key={f} onClick={() => go('files', f)}>
                <Files />
                <span>{f}</span>
              </button>
            ))}
          </div>
          {!d.recent.length && <p>Files opened during this project session appear here.</p>}
          {has('files') && (
            <button className="od-quiet" onClick={() => go('files')}>
              <FolderOpen /> Browse files
            </button>
          )}
        </div>
        <div>
          <h3>
            <GitBranch /> Changed files
          </h3>
          <ChangedFiles {...props} limit={5} />
          {d.git?.detail && <small>{d.git.detail}</small>}
          {d.git?.truncated && <small>Partial review</small>}
        </div>
      </div>
      <h3>
        <Activity /> Recent Build tasks
      </h3>
      <div className="od-path-list">
        {tasks.slice(0, 6).map((t) => (
          <button key={t.id} onClick={() => select(t)}>
            <Clock3 />
            <span>{label(t)}</span>
            <small>{t.status}</small>
          </button>
        ))}
      </div>
      {!tasks.length && <p>No previous tasks for this project.</p>}
      <button className="od-quiet" onClick={access}>
        <ShieldCheck /> Review project access
      </button>
    </section>
  );
}

export function ReportPanel({
  mode,
  data: d,
  go,
  grants,
  activity,
}: ProjectActions & { mode: 'changes' | 'problems' | 'activity' }) {
  if (mode === 'activity')
    return (
      <section className="od-report">
        <button className="od-quiet" onClick={activity}>
          Open activity and agent controls <ArrowUpRight />
        </button>
        {d.reviewRows.map((item) => (
          <details key={item.id}>
            <summary>
              {item.title} · {item.status}
            </summary>
            <pre>{item.detail}</pre>
          </details>
        ))}
        {!d.reviewRows.length && <p>No agent activity in this task yet.</p>}
      </section>
    );
  if (mode === 'changes')
    return (
      <section className="od-report">
        <div className="od-row">
          <h3>Files changed in this view</h3>
          <button className="od-quiet" onClick={() => go('git')}>
            <GitBranch />
            Review Git
          </button>
        </div>
        <ChangedFiles data={d} go={go} grants={grants} />
        <small>
          Includes saved edits, reported agent edits this turn and the latest Git review. {d.git?.detail}{' '}
          {d.git?.truncated ? 'Partial review.' : ''}
        </small>
      </section>
    );
  return (
    <section className="od-report">
      <div className="od-row">
        <h3>Problems</h3>
        <button className="od-quiet" onClick={() => go('checks')}>
          <ListChecks />
          Open checks
        </button>
      </div>
      {d.stale && <p>Files changed after the last scan. Run checks again.</p>}
      {d.problems.map((issue, i) => (
        <button
          className="od-problem"
          key={i}
          onClick={() => go('files', issue.path)}
          disabled={!safeFile(issue.path)}
        >
          <CircleDashed />
          <strong>
            {issue.path}
            {issue.line ? ' · ' + issue.line : ''}
          </strong>
          {issue.problem}
        </button>
      ))}
      {d.failed.map((item, i) => (
        <p key={i}>Last Windows check failed · {item.kind}</p>
      ))}
      {!d.problems.length &&
        !d.failed.length &&
        (d.scan?.checked ? (
          <p>
            <CircleCheck /> No issues in scanned files.
          </p>
        ) : (
          <p>No project scan to show. Open Checks for the available checks.</p>
        ))}
      {(d.scan?.truncated || !!d.scan?.skipped) && <p>Partial scan. Some files were skipped.</p>}
    </section>
  );
}

export function StatusBar({
  data,
  go,
  grants,
  access,
  previewCaption,
}: ProjectActions & { previewCaption?: Ref<HTMLSpanElement> }) {
  return (
    <footer className="od-build-status" aria-label="Project status">
      <button onClick={() => go('git')}>
        <GitBranch />
        {data.git?.branch || 'Git'}
      </button>
      <button onClick={() => go('changes')}>
        <Files />
        {data.files.length ? data.files.length + ' changed file' + (data.files.length === 1 ? '' : 's') : 'Changes'}
      </button>
      <button onClick={() => go('checks')}>
        <ListChecks />
        {data.checks}
      </button>
      <span className="od-preview-status" ref={previewCaption} />
      <button onClick={() => go('preview')}>
        <Monitor />
        {grants.includes('preview') ? 'Preview' + (data.status ? ' · ' + data.status : '') : 'Preview locked'}
      </button>
      <button onClick={access}>
        {grants.includes('trusted') ? <ShieldCheck /> : <LockKeyhole />}
        {grants.includes('trusted') ? 'Trusted access' : 'Project access'}
      </button>
    </footer>
  );
}
