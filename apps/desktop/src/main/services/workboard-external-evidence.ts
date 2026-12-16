import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { cleanWorkspaceRevision } from './build-mode/workspace-revision';

type Kind = 'test' | 'review';
type Link = { repo: string; resource: string; id: string; kind: Kind };
type Receipt = { roots: string[]; repo: string; revision: string; proof: string; expires: number };
const receipts = new Map<string, Receipt>();
const inFlight = new Map<string, symbol>();
const cacheKey = (project: string, kind: Kind, url: string) => JSON.stringify([project, kind, url]);

function githubLink(kind: Kind, url: string): Link | undefined {
  const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(actions\/runs|pull)\/([1-9]\d{0,15})\/?$/.exec(url);
  if (!match || match[1].split('/').some(part => part === '.' || part === '..') || (kind === 'test') !== (match[2] === 'actions/runs')) return;
  return { repo: match[1].toLowerCase(), resource: match[2], id: match[3], kind };
}

function localOrigin(root: string) {
  const result = spawnSync('git', ['-C', root, 'remote', 'get-url', 'origin'], { encoding: 'utf8', windowsHide: true, timeout: 2000, maxBuffer: 4000 });
  if (result.status !== 0) return;
  return /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+)$/i.exec(result.stdout.trim())?.[1].replace(/\.git$/i, '').toLowerCase();
}

async function github(endpoint: string) {
  // Use only fixed, validated API paths. gh's credential stays in its own process.
  try {
    const { stdout } = await promisify(execFile)('gh', ['api', '--hostname', 'github.com', endpoint],
      { windowsHide: true, timeout: 8000, maxBuffer: 2_000_000, env: { ...process.env, GH_PROMPT_DISABLED: '1' } });
    return JSON.parse(stdout);
  } catch {
    const response = await fetch('https://api.github.com/' + endpoint, { headers: { Accept: 'application/vnd.github+json' },
      redirect: 'error', signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error('GitHub could not verify the linked evidence.');
    return response.json();
  }
}

export async function remoteVerdict(link: Link, revision: string, get = github): Promise<string | undefined> {
  const base = 'repos/' + link.repo + '/';
  if (link.kind === 'test') {
    const run = await get(base + 'actions/runs/' + link.id);
    if (String(run?.id) === link.id && run.repository?.full_name?.toLowerCase() === link.repo && run.head_sha === revision &&
        run.status === 'completed' && run.conclusion === 'success' && Number.isSafeInteger(run.run_attempt)) return 'run/' + run.id + '/' + run.run_attempt;
    return;
  }
  const pr = await get(base + 'pulls/' + link.id);
  if (String(pr?.number) !== link.id || pr.base?.repo?.full_name?.toLowerCase() !== link.repo || pr.head?.sha !== revision ||
      pr.draft !== false || (pr.state !== 'open' && !pr.merged_at)) return;
  const reviews = new Map<string,{ state: string; commit_id: string; id: number }>();
  for (let page = 1; page <= 5; page++) {
    const rows = await get(base + 'pulls/' + link.id + '/reviews?per_page=100&page=' + page);
    if (!Array.isArray(rows) || rows.length > 100) return;
    for (const review of rows) {
      if (!review?.user?.login || !Number.isSafeInteger(review.id)) return;
      if (['APPROVED','CHANGES_REQUESTED','DISMISSED'].includes(review.state)) reviews.set(review.user.login.toLowerCase(),review);
    }
    if (rows.length === 100) continue;
    const latest = [...reviews.values()];
    if (latest.some(r => r.state === 'CHANGES_REQUESTED')) return;
    const approvals = latest.filter(r => r.state === 'APPROVED' && r.commit_id === revision).map(r => r.id).sort();
    return approvals.length ? 'review/' + approvals.join(',') : undefined;
  }
}

export function currentExternalProof(project: string, kind: Kind, url: string): string | undefined {
  const key = cacheKey(project, kind, url), receipt = receipts.get(key);
  if (!receipt) return;
  if (receipt.expires <= Date.now() || receipt.roots.some(root => localOrigin(root) !== receipt.repo || cleanWorkspaceRevision(root) !== receipt.revision)) {
    receipts.delete(key);
    return;
  }
  return receipt.revision + '/' + receipt.proof;
}

export async function refreshExternalProof(project: string, kind: Kind, url: string, roots: string[]) {
  const key = cacheKey(project,kind,url);
  const attempt = Symbol();
  inFlight.delete(key);
  receipts.delete(key);
  const link = githubLink(kind,url);
  if (!link) return;
  const matches = roots.filter(root => localOrigin(root) === link.repo);
  if (!matches.length) return;
  const revisions = matches.map(cleanWorkspaceRevision);
  const revision = revisions[0];
  if (!revision || revisions.some(value => value !== revision)) return;
  inFlight.set(key, attempt);
  try {
    const proof = await remoteVerdict(link,revision);
    if (proof && inFlight.get(key) === attempt) {
      if (receipts.size >= 256) receipts.delete(receipts.keys().next().value!);
      receipts.set(key,{ roots: matches, repo: link.repo, revision, proof, expires: Date.now() + 120_000 });
    }
  } catch { /* Links remain available for inspection when GitHub is offline. */ }
  finally { if (inFlight.get(key) === attempt) inFlight.delete(key); }
}
