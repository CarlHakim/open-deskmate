import type { BuildGitSummary, BuildQualityCheckRun } from '@accomplish/shared';
import type { ProjectCheckReport, ProjectGitReport, ProjectSummary } from '@shared/types/desk-web';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type Chat, errorText } from './web-state';
import type { WebCall } from './api';

type Delta = { path: string; status?: string; added?: number; removed?: number };
type Data = {
  git?: Omit<ProjectGitReport, 'files'> & { files: Delta[] };
  scan?: ProjectCheckReport;
  summary?: ProjectSummary;
  status?: string;
  recent: string[];
  saved: string[];
  stale?: boolean;
  error?: string;
};
const blank = (): Data => ({ recent: [], saved: [] });
function recent(files: string[], name: string) {
  return [name, ...files.filter((p) => p !== name)].slice(0, 12);
}
export function safeFile(name: string) {
  return (
    !!name &&
    name.length <= 720 &&
    !/[\\:]/.test(name) &&
    !name.split('/').some((s) => !s || s === '.' || s === '..')
  );
}
export function useInsights(
  call: WebCall,
  identity: string,
  project: string,
  grants: string[],
  changes: string[],
  task?: Chat,
  lastEdit?: string
) {
  const [snapshot, save] = useState<{ identity: string; data: Data }>();
  const current = useRef(identity);
  current.current = identity;
  const data = snapshot?.identity === identity ? snapshot.data : blank();
  const update = useCallback(
    (fn: (data: Data) => Data) => {
      if (identity === current.current)
        save((old) => ({ identity, data: fn(old?.identity === identity ? old.data : blank()) }));
    },
    [identity]
  );
  useEffect(() => {
    save((old) => (old?.identity === identity ? old : undefined));
  }, [identity]);
  // A second agent edit can touch the same path without increasing the file count.
  useEffect(() => {
    if (lastEdit)
      save((old) =>
        old?.identity === identity && old.data.scan ? { ...old, data: { ...old.data, stale: true } } : old
      );
  }, [identity, lastEdit]);
  const observe = useCallback(
    (op: string, value: unknown) => {
      if (!value) return;
      if (op === 'projectSummary') update((d) => ({ ...d, summary: value as ProjectSummary }));
      if (op === 'projectChecks') update((d) => ({ ...d, scan: value as ProjectCheckReport, stale: false }));
      if (op === 'projectGit') update((d) => ({ ...d, git: value as ProjectGitReport }));
      if (op === 'git') {
        const g = value as BuildGitSummary;
        update((d) => ({
          ...d,
          git: {
            repository: g.isRepository,
            branch: g.branch,
            commit: g.commit,
            files: (g.files || []).map((f) => ({
              path: f.relativePath,
              status: f.status,
              added: f.addedLines,
              removed: f.deletedLines,
            })),
          },
        }));
      }
      if (op === 'checks' || op === 'runChecks') {
        const r = value as BuildQualityCheckRun;
        if (r.startedAt && Array.isArray(r.checks))
          update((d) => ({
            ...d,
            summary: {
              ...d.summary,
              previous: {
                startedAt: r.startedAt,
                status: r.status,
                checks: r.checks.map(({ kind, status }) => ({ kind, status })),
              },
            },
          }));
      }
    },
    [update]
  );
  const onRuntime = useCallback(
    (status: string) => update((d) => (d.status === status ? d : { ...d, status })),
    [update]
  );
  const [revision, refresh] = useState(0);
  const review = grants.includes('inspect') && grants.includes('files');
  const preview = grants.includes('preview');
  const inspect = useCallback(
    (showRuntime: boolean, withGit: boolean) => {
      let cancelled = false;
      const jobs = [
        ...(review ? ['projectSummary'] : []),
        ...(preview && showRuntime ? ['runtime'] : []),
        ...(review && withGit ? ['projectGit'] : []),
      ];
      if (!jobs.length || !project) return;
      update((d) => ({ ...d, error: undefined }));
      jobs.forEach((op) => {
        void call<{ status: string }>('tools.' + op, { project })
          .then((value) => {
            if (cancelled || !value) return;
            if (op === 'runtime') onRuntime(value.status);
            else observe(op, value);
          })
          .catch((e) => {
            if (!cancelled) update((d) => ({ ...d, error: errorText(e) }));
          });
      });
      return () => {
        cancelled = true;
      };
    },
    [review, preview, call, observe, project, onRuntime, update]
  );
  const opened = useCallback((name: string) => update((d) => ({ ...d, recent: recent(d.recent, name) })), [update]);
  const edited = useCallback(
    (name: string) => update((d) => ({ ...d, saved: recent(d.saved, name), stale: true })),
    [update]
  );
  const files = useMemo(() => {
    const map = new Map<string, Delta>();
    for (const name of changes) {
      const path = name.replaceAll('\\', '/').replace(/^\.\//, '');
      if (safeFile(path)) map.set(path, { path, status: 'Agent edit' });
    }
    for (const name of data.saved) map.set(name, { path: name, status: 'Saved' });
    for (const item of data.git?.files || []) map.set(item.path, item);
    return [...map.values()];
  }, [changes, data.saved, data.git]);
  const previous = data.summary?.previous;
  const scan = data.scan;
  const problems = scan?.issues || [];
  const failed = previous?.checks.filter((c) => c.status === 'failed') || [];
  const checks = scan
    ? data.stale
      ? 'Scan outdated'
      : problems.length
        ? problems.length + ' scan issues'
        : scan.truncated || scan.skipped
          ? 'Partial scan'
          : scan.checked
            ? 'No scan issues'
            : 'No files scanned'
    : previous
      ? 'Last checks · ' + previous.status
      : 'Checks';
  const reviewRows = useMemo(() => task?.activity?.slice(-60).reverse() || [], [task?.activity]);
  return {
    ...data,
    inspect,
    observe,
    opened,
    edited,
    onRuntime,
    files,
    review,
    previous,
    problems,
    failed,
    checks,
    reviewRows,
    revision,
    refresh: () => refresh((n) => n + 1),
  };
}
export type Insights = ReturnType<typeof useInsights>;
