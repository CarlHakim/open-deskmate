const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { existsSync } = require('node:fs');
const { readFile, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const hash = value => createHash('sha256').update(value).digest('hex');
const evidenceFile = profile => path.join(path.dirname(profile), 'original-harness-trial.json');

// Read the actual committed observations independently of the app's computed digest or UI.
function originalRecord(profile, installed, id) {
  const dirs = installed
    ? ['Open Deskmate', 'OpenDeskmate', '@accomplish/desktop'].map(dir => path.join(process.env.APPDATA, dir))
    : [profile];
  const matches = [];
  for (const dir of dirs) {
    const file = path.join(dir, 'harness-lab.sqlite');
    if (!existsSync(file)) continue;
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const row = db.prepare('SELECT payload FROM trials WHERE id=?').get(id);
      if (row) matches.push(JSON.parse(row.payload));
    } finally { db.close(); }
  }
  assert.equal(matches.length, 1, 'Expected exactly one stored original trial in the upgrade profile');
  return matches[0];
}

function fingerprint(record) {
  assert.equal(record.raw?.length, 1, 'Missing the completed pair of original solver observations');
  assert.equal(record.pairs?.length, 1);
  assert.equal(record.calls?.filter(c => c.state === 'settled').length, 2);
  assert.ok(record.manifest?.solver?.length && record.graderDigest && record.scope?.agentId);
  return {
    id: record.view.id, scope: record.scope, appVersion: record.appVersion, suite: record.suite,
    modelDigest: record.modelDigest, candidateDigest: record.view.digest, evidenceDigest: record.view.evidenceDigest,
    graderDigest: record.graderDigest, createdAt: record.view.createdAt,
    raw: hash(JSON.stringify(record.raw)), scores: hash(JSON.stringify(record.pairs)),
    calls: hash(JSON.stringify(record.calls)), fixtures: hash(JSON.stringify(record.manifest)),
    proposal: hash(JSON.stringify([record.reviewDigest, record.baseline, record.candidate])),
    checks: hash(JSON.stringify(record.view.productGates)),
  };
}

function verifiedEvents(audit, row) {
  const { events, head } = JSON.parse(audit);
  let previous = null;
  let terminal = false;
  for (const [i, event] of events.entries()) {
    const body = JSON.parse(event.body);
    assert.equal(body.seq, i + 1);
    assert.equal(body.previous, previous);
    assert.equal(hash(event.body), event.digest);
    if (body.trialId === row.id && body.action === row.state) {
      assert.equal(body.candidateDigest, row.digest);
      assert.equal(body.evidenceDigest, row.evidenceDigest);
      terminal = true;
    }
    previous = event.digest;
  }
  assert.equal(previous, head);
  assert.ok(terminal, 'Missing terminal audit event for the original experiment');
  return events.map(event => event.digest);
}

function visibleEvidence(row) {
  assert.ok(row, 'The same original trial ID must remain accessible through the app');
  const fields = ['id', 'createdAt', 'finishedAt', 'model', 'solverEndpoint', 'kind', 'value', 'digest', 'evidenceDigest',
    'state', 'outcome', 'completedPairs', 'baselineCriteria', 'candidateCriteria', 'baselineTokens', 'candidateTokens',
    'tokensUsed', 'tokensReserved', 'observations'];
  return Object.fromEntries(fields.filter(key => row[key] !== undefined).map(key => [key, row[key]]));
}

async function saveOriginal(profile, installed, version, scope, row, audit, marker) {
  const record = originalRecord(profile, installed, row.id);
  assert.deepEqual(JSON.parse(record.raw?.[0]?.baseline), { fixture: marker, call: 1 });
  assert.deepEqual(JSON.parse(record.raw?.[0]?.candidate), { fixture: marker, call: 2 });
  const data = fingerprint(record);
  assert.match(data.modelDigest, /^[a-f0-9]{64}$/);
  assert.equal(data.appVersion, version);
  assert.equal(data.id, row.id);
  assert.equal(data.scope.agentId, scope.agentId);
  assert.equal(data.evidenceDigest, row.evidenceDigest);
  assert.match(data.evidenceDigest, /^[a-f0-9]{64}$/);
  const manifest = { version, scope, data, visible: visibleEvidence(row), audit: verifiedEvents(audit, row) };
  await writeFile(evidenceFile(profile), JSON.stringify(manifest), { flag: 'wx' });
  console.log('Captured original packaged trial', row.id, 'from', version, 'with evidence SHA-256', row.evidenceDigest);
}

async function verifyOriginal(page, profile, installed, version, currentPolicy) {
  const original = JSON.parse(await readFile(evidenceFile(profile), 'utf8'));
  assert.notEqual(original.version, version, 'Evidence preservation requires two different packaged app versions');
  const { scope } = original;
  const dispatch = command => page.evaluate(([s, c]) => window.accomplish.harnessLab(s, c), [scope, command]);
  const view = await dispatch({ action: 'view' });
  assert.equal(view.enabled, true, 'The upgrade lost the original workspace opt-in');
  const row = view.trials.find(v => v.id === original.data.id);
  assert.deepEqual(visibleEvidence(row), original.visible);
  assert.deepEqual(fingerprint(originalRecord(profile, installed, row.id)), original.data);
  const audit = verifiedEvents((await dispatch({ action: 'exportAudit' })).auditExport, row);
  assert.deepEqual(audit.slice(0, original.audit.length), original.audit, 'The pre-upgrade audit chain must remain intact');
  if (currentPolicy === original.data.graderDigest) {
    await dispatch({ action: 'replay', trialId: row.id });
    const next = JSON.parse((await dispatch({ action: 'exportAudit' })).auditExport);
    const replay = JSON.parse(next.events.at(-1).body);
    assert.equal(replay.action, 'scores replayed');
    assert.equal(replay.trialId, row.id);
    assert.equal(replay.evidenceDigest, row.evidenceDigest);
    console.log('Offline replay reproduced the original scores after the packaged upgrade.');
  } else {
    assert.match(currentPolicy, /^[a-f0-9]{64}$/);
    await assert.rejects(dispatch({ action: 'replay', trialId: row.id }), /grader version does not match/);
    console.log('The grader changed. Original observations and scores were preserved and incompatible replay was refused.');
  }
  console.log('Verified the same trial, raw observations, pinned model, scores, token ledger, and original audit prefix:', row.id);
}

module.exports = { fingerprint, saveOriginal, verifiedEvents, verifyOriginal };
