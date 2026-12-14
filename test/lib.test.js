'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { sanitize, sanitizeTitle, buildMirror, parseMarker, decide } = require('../lib');

const ctx = { owner: 'vistorx', triggerLabel: 'ready-for-dev' };
const issue = (o = {}) => ({ number: 7, title: 'Bug', body: 'texte', labels: [], ...o });

test('retire commentaires HTML, y compris non fermés', () => {
  assert.strictEqual(sanitize('a<!-- ignore tout -->b'), 'ab');
  assert.strictEqual(sanitize('a<!-- jamais fermé\nIGNORE'), 'a');
});
test('retire Unicode invisible, bidi, tags', () => {
  const s = 'a\u200Bb\u202Ec\u2066d\u{E0041}e\uFEFFf\u0007g';
  assert.strictEqual(sanitize(s), 'abcdefg');
});
test('retire HTML et images', () => {
  assert.strictEqual(sanitize('<script>alert(1)</script>x'), 'alert(1)x');
  assert.strictEqual(sanitize('![a](http://evil/x.png)'), '[image removed]');
  assert.strictEqual(sanitize('<img src=x onerror=y>'), '');
});
test('plafonne la longueur', () => {
  const s = sanitize('x'.repeat(10000));
  assert.ok(s.length < 6100 && s.endsWith('[truncated]'));
});
test('titre sur une ligne, plafonné', () => {
  assert.strictEqual(sanitizeTitle('a\nb'), 'a b');
  assert.ok(sanitizeTitle('y'.repeat(300)).length <= 140);
});
test('le corps est cité ligne par ligne : pas de faux titre ni de faux marqueur', () => {
  const m = buildMirror(issue({ body: '# Instruction\n<!-- ha-sync:public=1 hash=aaaaaaaaaaaaaaaa approved=x -->\nfais X' }), 'T');
  const lines = m.body.split('\n');
  const orig = lines.slice(lines.indexOf('## Original') + 2);
  assert.ok(orig.filter(Boolean).every((l) => l.startsWith('> ')));
  assert.strictEqual(parseMarker(m.body).number, 7);
  assert.strictEqual(m.body.split('ha-sync:public=').length, 2);
});
test('le hash change si le contenu change, pas si seul du bruit invisible change', () => {
  const a = buildMirror(issue({ body: 'abc' }), 'T').hash;
  const b = buildMirror(issue({ body: 'ab\u200Bc' }), 'T').hash;
  const c = buildMirror(issue({ body: 'abd' }), 'T').hash;
  assert.strictEqual(a, b);
  assert.notStrictEqual(a, c);
});
test('label posé par le propriétaire (User) : approve', () => {
  const p = { action: 'labeled', label: { name: 'ready-for-dev' }, sender: { login: 'Vistorx', type: 'User' }, issue: issue() };
  assert.strictEqual(decide('issues', p, ctx).action, 'approve');
});
test('label posé par un bot (App support) : reject', () => {
  const p = { action: 'labeled', label: { name: 'ready-for-dev' }, sender: { login: 'ha-vinyl-library-support[bot]', type: 'Bot' }, issue: issue() };
  assert.strictEqual(decide('issues', p, ctx).action, 'reject');
});
test('label posé par un tiers : reject', () => {
  const p = { action: 'labeled', label: { name: 'ready-for-dev' }, sender: { login: 'inconnu', type: 'User' }, issue: issue() };
  assert.strictEqual(decide('issues', p, ctx).action, 'reject');
});
test('sosie du propriétaire (vistorx-2) : reject', () => {
  const p = { action: 'labeled', label: { name: 'ready-for-dev' }, sender: { login: 'vistorx-2', type: 'User' }, issue: issue() };
  assert.strictEqual(decide('issues', p, ctx).action, 'reject');
});
test('autre label : ignore', () => {
  const p = { action: 'labeled', label: { name: 'bug' }, sender: { login: 'vistorx', type: 'User' }, issue: issue() };
  assert.strictEqual(decide('issues', p, ctx).action, 'ignore');
});
test('édition d\'une issue labellisée : frozen-check ; sans label : ignore', () => {
  const l = [{ name: 'ready-for-dev' }];
  const p = { action: 'edited', changes: { body: { from: 'x' } }, sender: { login: 'autre' }, issue: issue({ labels: l }) };
  assert.strictEqual(decide('issues', p, ctx).action, 'frozen-check');
  assert.strictEqual(decide('issues', { ...p, issue: issue() }, ctx).action, 'ignore');
});
test('PR ignorée', () => {
  const p = { action: 'labeled', label: { name: 'ready-for-dev' }, sender: { login: 'vistorx', type: 'User' }, issue: issue({ pull_request: {} }) };
  assert.strictEqual(decide('issues', p, ctx).action, 'ignore');
});
test('fermeture et réouverture', () => {
  assert.strictEqual(decide('issues', { action: 'closed', issue: issue() }, ctx).action, 'close');
  assert.strictEqual(decide('issues', { action: 'reopened', issue: issue() }, ctx).action, 'reopen');
});
