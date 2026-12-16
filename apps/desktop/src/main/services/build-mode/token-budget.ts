import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { app } from 'electron';
import { DEFAULT_BUILD_TOKEN_LIMIT, type BuildTokenBudgetStatus } from '@accomplish/shared';
import { BuildBudgetError, BuildTokenBudgetLedger } from './token-budget-ledger';

let ledger: BuildTokenBudgetLedger | undefined;
let endpoint: Promise<string> | undefined;
let server: Server | undefined;
const keysByScope = new Map<string, string>();
const scopesByKey = new Map<string, string>();

function getLedger(): BuildTokenBudgetLedger {
  return ledger ??= new BuildTokenBudgetLedger(join(app.getPath('userData'), 'build-token-budgets.sqlite'));
}

export function getBuildTokenBudget(scope: string): BuildTokenBudgetStatus {
  const store = getLedger();
  store.initialize(scope, DEFAULT_BUILD_TOKEN_LIMIT);
  return store.snapshot(scope);
}

export function setBuildTokenBudget(scope: string, limit: number | import('@accomplish/shared').BuildBudgetPolicy): BuildTokenBudgetStatus {
  const store = getLedger();
  store.initialize(scope, DEFAULT_BUILD_TOKEN_LIMIT);
  return store.setLimit(scope, limit);
}

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  response.setHeader('content-type', 'application/json');
  response.setHeader('cache-control', 'no-store');
  try {
    const bearer = request.headers.authorization;
    const scope = bearer?.startsWith('Bearer ') && scopesByKey.get(bearer.slice(7));
    if (!scope || request.headers.origin) throw new BuildBudgetError('Unauthorized.', 403);
    if (request.method !== 'POST' || (request.url !== '/reserve' && request.url !== '/settle')) {
      throw new BuildBudgetError('Unknown budget operation.', 404);
    }
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of request) {
      length += chunk.length;
      if (length > 1024) throw new BuildBudgetError('Payload too large.', 413);
      chunks.push(chunk);
    }
    let payload: { requestId?: unknown; tokens?: unknown; cachedInput?: unknown } | null;
    try {
      payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new BuildBudgetError('Invalid request.', 400);
    }
    if (typeof payload?.requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(payload.requestId)
      || typeof payload.tokens !== 'number'
      || (payload.cachedInput !== undefined && typeof payload.cachedInput !== 'number')) {
      throw new BuildBudgetError('Invalid request.', 400);
    }
    const result = request.url === '/reserve'
      ? getLedger().reserve(scope, payload.requestId, payload.tokens)
      : getLedger().settle(scope, payload.requestId, payload.tokens, payload.cachedInput);
    response.end(JSON.stringify(result));
  } catch (error) {
    response.statusCode = error instanceof BuildBudgetError ? error.status : 503;
    response.end(JSON.stringify({ error: error instanceof BuildBudgetError ? error.message : 'Build token ledger unavailable.' }));
  }
}

function startServer(): Promise<string> {
  const localServer = createServer({ requestTimeout: 10_000 }, (req, res) => void handle(req, res));
  server = localServer;
  return new Promise<string>((resolve, reject) => {
    localServer.once('error', reject);
    localServer.listen(0, '127.0.0.1', () => {
      const address = localServer.address();
      if (!address || typeof address === 'string') {
        localServer.close();
        reject(new Error('Could not bind the Build token ledger.'));
        return;
      }
      localServer.unref();
      resolve(`http://127.0.0.1:${address.port}`);
    });
  }).catch((error) => {
    endpoint = undefined;
    throw error;
  });
}

export async function getBuildTokenBudgetEnv(
  scope: string,
  initialLimit = DEFAULT_BUILD_TOKEN_LIMIT,
): Promise<Record<string, string>> {
  getLedger().initialize(scope, initialLimit);
  const url = await (endpoint ??= startServer());
  let key = keysByScope.get(scope);
  if (!key) {
    key = randomBytes(32).toString('hex');
    keysByScope.set(scope, key);
    scopesByKey.set(key, scope);
  }
  return { OPENDESKMATE_BUILD_BUDGET_URL: url, OPENDESKMATE_BUILD_BUDGET_KEY: key };
}

export function closeBuildTokenBudget(): void {
  server?.close();
  server?.closeAllConnections();
  server = undefined;
  endpoint = undefined;
  keysByScope.clear();
  scopesByKey.clear();
  ledger?.close();
  ledger = undefined;
}
