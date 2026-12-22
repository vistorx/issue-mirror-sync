'use strict';
// Deux dépôts publics, un seul tracker : exécute index.js avec une fausse API GitHub.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { buildMirror, parseMarker, isMirrorOf } = require('../lib');

const MAIN = 'o/main';
const HA = 'o/ha';
const issue = (o = {}) => ({ number: 7, title: 'Bug', body: 'texte', state: 'open', labels: [{ name: 'ready-for-dev' }], ...o });

function run(repo, payload, tracker, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ims-'));
  const f = (n) => path.join(dir, n);
  fs.writeFileSync(f('event.json'), JSON.stringify(payload));
  fs.writeFileSync(f('db.json'), JSON.stringify(tracker));
  fs.writeFileSync(f('mock.js'), `
    const fs = require('fs'); const db = JSON.parse(fs.readFileSync(${JSON.stringify(f('db.json'))}));
    const save = () => fs.writeFileSync(${JSON.stringify(f('db.json'))}, JSON.stringify(db));
    global.fetch = async (url, o = {}) => {
      const u = new URL(url); const b = o.body ? JSON.parse(o.body) : null; let out = null;
      const m = /issues\\/(\\d+)(\\/labels(?:\\/(.+))?)?$/.exec(u.pathname);
      if (o.method === 'GET') out = db;
      else if (!m) { out = { number: db.length + 1, state: 'open', ...b }; db.push(out); }
      else { const i = db.find((x) => x.number === Number(m[1]));
        if (m[3]) i.labels = i.labels.filter((l) => l !== m[3]);
        else if (m[2]) i.labels.push(...b.labels);
        else Object.assign(i, b);
        out = i; }
      save(); return { ok: true, status: 200, text: async () => JSON.stringify(out) };
    };`);
  const r = spawnSync(process.execPath, ['-r', f('mock.js'), path.join(__dirname, '..', 'index.js')], { encoding: 'utf8', env: {
    PATH: process.env.PATH, GITHUB_REPOSITORY: repo, GITHUB_EVENT_NAME: 'issues', GITHUB_EVENT_PATH: f('event.json'),
    OWNER_LOGIN: 'o', TRACKER_REPO: 'o/tracker', TRACKER_TOKEN: 'x', DRY_RUN: 'false', ...extra } });
  const db = JSON.parse(fs.readFileSync(f('db.json')));
  fs.rmSync(dir, { recursive: true });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  return db;
}
const labeled = (i) => ({ action: 'labeled', label: { name: 'ready-for-dev' }, sender: { login: 'o', type: 'User' }, issue: i });
const HAENV = { TITLE_PREFIX: 'ha', SOURCE_LABEL: 'repo:ha' };
// miroir au format d'origine, sans dépôt
const legacy = () => [{ number: 1, state: 'open', labels: ['mirror'], title: '[#7] Bug', body: buildMirror(issue(), 'T').body }];

test('même numéro dans deux dépôts : deux miroirs, aucun écrasement', () => {
  const before = legacy();
  const db = run(HA, labeled(issue({ title: 'Autre', body: 'ha' })), before, HAENV);
  assert.strictEqual(db.length, 2);
  assert.deepStrictEqual(db[0], before[0]);
  assert.strictEqual(db[1].title, '[ha#7] Autre');
  assert.deepStrictEqual(db[1].labels, ['mirror', 'needs-triage', 'repo:ha']);
  assert.strictEqual(parseMarker(db[1].body).repo, HA);
});
test('fermer ou modifier l\'issue HA ne touche que le miroir HA', () => {
  let db = run(HA, labeled(issue({ body: 'ha' })), legacy(), HAENV);
  db = run(HA, { action: 'edited', changes: { body: { from: 'ha' } }, sender: { login: 'x' }, issue: issue({ body: 'ha 2' }) }, db, HAENV);
  assert.ok(db[1].labels.includes('source-changed') && !db[0].labels.includes('source-changed'));
  db = run(HA, { action: 'closed', issue: issue() }, db, HAENV);
  assert.deepStrictEqual(db.map((i) => i.state), ['open', 'closed']);
});
test('le dépôt d\'origine retrouve ses anciens miroirs, sans doublon', () => {
  let db = run(MAIN, labeled(issue()), legacy(), { LEGACY_MARKERS: 'true' });
  assert.deepStrictEqual(db, legacy());
  db = run(MAIN, labeled(issue({ body: 'v2' })), db, { LEGACY_MARKERS: 'true' });
  assert.strictEqual(db.length, 1);
  assert.strictEqual(parseMarker(db[0].body).repo, MAIN);
});
test('sans miroir dans ce dépôt, une fermeture ne fait rien', () => {
  assert.deepStrictEqual(run(HA, { action: 'closed', issue: issue() }, legacy(), HAENV), legacy());
});
test('isMirrorOf : dépôt exact, casse ignorée, ancien marqueur refusé par défaut', () => {
  assert.ok(isMirrorOf({ number: 7, repo: 'O/Main' }, 7, MAIN));
  assert.ok(!isMirrorOf({ number: 7, repo: HA }, 7, MAIN, true));
  assert.ok(!isMirrorOf({ number: 7, repo: null }, 7, HA));
  assert.ok(isMirrorOf({ number: 7, repo: null }, 7, MAIN, true));
});
