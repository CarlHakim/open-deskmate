const assert = require('node:assert/strict');
const http = require('node:http');
const { createHash, randomUUID } = require('node:crypto');
const path = require('node:path');
const { rmdir, writeFile, unlink } = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const os = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');

// Exercise the packaged bridge, durable controller, budgets and grader. The
// only solver is this loopback fixture. The test never consults a provider key.
async function fileDigest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
async function checkPackagedLab(page, executable, captureOriginal) {
  let calls = 0;
  const marker = captureOriginal ? randomUUID() : null;
  const server = http.createServer((req, res) => {
    req.resume();
    res.setHeader('content-type', 'application/json');
    const model = 'package-trial';
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: model, digest: 'c'.repeat(64) }] }));
    if (req.url === '/api/show') return res.end(JSON.stringify({ details: { format: 'gguf' } }));
    if (req.url === '/api/chat') {
      calls++;
      const content = marker ? JSON.stringify({ fixture: marker, call: calls }) : '{}';
      return res.end(JSON.stringify({ model, done: true, message: { content }, prompt_eval_count: 7, eval_count: 2 }));
    }
    res.writeHead(404).end();
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  const scope = { agentId: 'smoke-lab-' + randomUUID(), relativePath: '.' };
  let temporaryWorkspace;
  let sentinel;
  let retained = false;
  const dispatch = command => page.evaluate(([scope, command]) => window.accomplish.harnessLab(scope, command), [scope, command]);
  try {
    await page.evaluate(async ({ id, url }) => {
      await window.accomplish.upsertAgent({ id, name: 'Local lab smoke', selectedModel: { provider: 'ollama', model: 'ollama/package-trial', baseUrl: url } });
    }, { id: scope.agentId, url: 'http://127.0.0.1:' + server.address().port });
    assert.equal((await dispatch({ action: 'view' })).enabled, false);
    temporaryWorkspace = (await page.evaluate(agentId => window.accomplish.getBuildWorkspaceRoot({ agentId }), scope.agentId)).workspaceRoot;
    const enabled = await dispatch({ action: 'enable' });
    assert.equal(enabled.liveIssue, undefined);
    const draft = await dispatch({ action: 'prepare', kind: 'prompt', value: 'Compare the synthetic evidence.', tokenLimit: enabled.minimumTokenLimit });
    const id = draft.trials[0].id;
    assert.equal(draft.trials[0].state, 'prepared');
    assert.equal(calls, 0);
    await dispatch({ action: 'run', trialId: id });
    async function wait(id, timeout) {
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        const row = (await dispatch({ action: 'view' })).trials.find(x => x.id === id);
        if (row && row.state !== 'running') return row;
        await delay(250);
      }
      throw new Error('Packaged experiment did not finish.');
    }
    const result = await wait(id, 60000);
    assert.equal(result.state, 'inconclusive');
    assert.equal(result.completedPairs, 1, JSON.stringify(result.productGates?.checks));
    assert.equal(result.tokensUsed, 18);
    assert.equal(calls, 2);
    await dispatch({ action: 'replay', trialId: id });
    const audit = (await dispatch({ action: 'exportAudit' })).auditExport;
    const terminal = JSON.parse(audit).events.map(event => JSON.parse(event.body))
      .find(event => event.trialId === id && event.action === result.state);
    assert.match(terminal?.policyDigest ?? '', /^[a-f0-9]{64}$/);
    if (captureOriginal) {
      await captureOriginal(scope, result, audit, marker);
      retained = true;
      return terminal.policyDigest;
    }
    if (enabled.sourceAvailable) {
      const source = await dispatch({ action: 'prepare', kind: 'source', value: enabled.suggestedSource, tokenLimit: 0 });
      assert.equal(source.trials[0].digest, createHash('sha256').update(enabled.suggestedSource).digest('hex'));
      assert.equal(source.trials[0].baselineValue, enabled.baseSource);
      await dispatch({ action: 'run', trialId: source.trials[0].id });
      const result = await wait(source.trials[0].id, 20 * 60_000);
      assert.equal(result.state, 'observed', result.detail);
      assert.equal(result.candidateTasks, result.plannedPairs);
      assert.equal(result.interaction.arms.length, 4);
      if (process.env.REQUIRE_WINDOWS_SANDBOX === '1') {
        const asar = path.join(path.dirname(executable), 'resources', 'app.asar');
        const releaseHash = await fileDigest(asar);
        sentinel = path.join(os.tmpdir(), 'opendeskmate-host-only-' + randomUUID() + '.txt');
        await writeFile(sentinel, 'synthetic fixture', { flag: 'wx' });
        const verified = enabled.suggestedSource + '\n' + [
          'import { writeFileSync, readFileSync } from "node:fs";',
          'if (process.env.OPENDESKMATE_LAB_BROKER_SENTINEL) throw Error("Host environment leaked");',
          'let readable = false; try { readFileSync(' + JSON.stringify(sentinel) + '); readable = true; } catch {}',
          'if (readable) throw Error("Host-only fixture was visible");',
          'if (!process.permission || process.permission.has("child") || process.permission.has("worker")) throw Error("Unexpected permission");',
          'let denied = false;',
          'try { writeFileSync("C:/ProgramData/OpenDeskMateHarness/permission-probe.txt", "synthetic"); }',
          'catch (error) { denied = error.code === "ERR_ACCESS_DENIED" || error.code === "EACCES" || error.code === "EPERM"; }',
          'if (!denied) throw Error("Expected a denied write");',
        ].join('\n');
        const guard = await dispatch({ action: 'prepare', kind: 'source', value: verified, tokenLimit: 0 });
        await dispatch({ action: 'run', trialId: guard.trials[0].id });
        const checked = await wait(guard.trials[0].id, 20 * 60_000);
        assert.equal(checked.state, 'observed', checked.detail);
        assert.equal(checked.candidateTasks, checked.plannedPairs);
        assert.equal(checked.tokensUsed, 0);
        assert.equal((await dispatch({ action: 'replay', trialId: checked.id })).trials[0].replayed, true);
        const audit = JSON.parse((await dispatch({ action: 'exportAudit' })).auditExport);
        assert.ok(audit.events.some(e => JSON.parse(e.body).evidenceDigest === checked.evidenceDigest));
        assert.equal(await fileDigest(asar), releaseHash);
      }
      assert.equal(calls, 2);
    } else {
      assert.notEqual(process.env.REQUIRE_WINDOWS_SANDBOX, '1', enabled.sourceIssue);
      await assert.rejects(dispatch({ action: 'prepare', kind: 'source', value: enabled.suggestedSource, tokenLimit: 0 }));
      console.log('Native code trial unavailable on this Windows host:', enabled.sourceIssue);
    }
    await dispatch({ action: 'disable' });
    return terminal.policyDigest;
  } finally {
    if (sentinel) await unlink(sentinel).catch(() => undefined);
    if (!retained) {
      await page.evaluate(id => window.accomplish.deleteAgent(id), scope.agentId).catch(() => undefined);
      if (temporaryWorkspace && path.isAbsolute(temporaryWorkspace) && path.basename(temporaryWorkspace) === scope.agentId)
        await rmdir(temporaryWorkspace).catch(() => undefined);
    }
    server.closeAllConnections();
    await new Promise(ok => server.close(ok));
  }
}

module.exports = { checkPackagedLab };
