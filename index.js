'use strict';
const fs = require('fs');
const { buildMirror, parseMarker, isMirrorOf, decide } = require('./lib');

const env = process.env;
const DRY = env.DRY_RUN !== 'false';
const ctx = { owner: env.OWNER_LOGIN, triggerLabel: env.TRIGGER_LABEL || 'ready-for-dev' };
const TRACKER = env.TRACKER_REPO; // owner/name
const API = 'https://api.github.com';
const SOURCE = env.GITHUB_REPOSITORY; // dépôt public d'origine, fourni par le runner
const LEGACY = env.LEGACY_MARKERS === 'true'; // reconnaît les anciens marqueurs sans dépôt
const SRC = { repo: SOURCE, prefix: env.TITLE_PREFIX || '' };

async function gh(method, path, body) {
  const r = await fetch(API + path, {
    method,
    headers: { Authorization: 'Bearer ' + env.TRACKER_TOKEN, Accept: 'application/vnd.github+json', 'User-Agent': 'issue-mirror-sync', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status}`);
  return text ? JSON.parse(text) : null;
}

async function notify(text) {
  const msg = (DRY ? '[SIMULATION] ' : '') + (env.NOTIFY_PREFIX ? `[${env.NOTIFY_PREFIX}] ` : '') + text;
  console.log('notify:', msg);
  if (!env.TG_TOKEN || !env.TG_CHAT) return;
  try {
    await fetch(`https://api.telegram.org/bot${env.TG_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: env.TG_CHAT, text: msg.slice(0, 1000), disable_web_page_preview: true }),
    });
  } catch (e) { console.log('telegram: échec', e.message); }
}

async function findMirror(n) {
  if (!env.TRACKER_TOKEN) return null;
  for (let page = 1; page < 20; page++) {
    const list = await gh('GET', `/repos/${TRACKER}/issues?labels=mirror&state=all&per_page=100&page=${page}`);
    for (const i of list) {
      const m = parseMarker(i.body);
      if (isMirrorOf(m, n, SOURCE, LEGACY)) return { number: i.number, state: i.state, hash: m.hash };
    }
    if (list.length < 100) break;
  }
  return null;
}

async function main() {
  if (!SOURCE) throw new Error('GITHUB_REPOSITORY manquant');
  const payload = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const d = decide(env.GITHUB_EVENT_NAME, payload, ctx);
  const n = payload.issue && payload.issue.number;
  console.log(`événement ${env.GITHUB_EVENT_NAME}/${payload.action} #${n} -> ${d.action}${d.why ? ' (' + d.why + ')' : ''}`);
  if (d.action === 'ignore') return;
  if (d.action === 'reject') { await notify(`Issue #${n} : ${d.why}. Ignoré, rien copié.`); return; }

  const mirror = await findMirror(n);
  const now = new Date().toISOString();

  if (d.action === 'approve') {
    const m = buildMirror(payload.issue, now, SRC);
    if (mirror && mirror.hash === m.hash) { console.log('miroir déjà à jour'); return; }
    if (DRY) { await notify(`Issue #${n} approuvée : ${mirror ? 'mise à jour du miroir #' + mirror.number : 'création d\'un miroir'} « ${m.title} » (${m.body.length} car.)`); return; }
    if (mirror) {
      await gh('PATCH', `/repos/${TRACKER}/issues/${mirror.number}`, { title: m.title, body: m.body });
      try { await gh('DELETE', `/repos/${TRACKER}/issues/${mirror.number}/labels/source-changed`); } catch (e) { /* absent */ }
      await notify(`Issue #${n} : miroir #${mirror.number} mis à jour après ta ré-approbation.`);
    } else {
      const c = await gh('POST', `/repos/${TRACKER}/issues`, { title: m.title, body: m.body, labels: ['mirror', 'needs-triage', ...(env.SOURCE_LABEL ? [env.SOURCE_LABEL] : [])] });
      if (payload.issue.state === 'closed') await gh('PATCH', `/repos/${TRACKER}/issues/${c.number}`, { state: 'closed' });
      await notify(`Issue #${n} copiée dans le tracker : #${c.number}${payload.issue.state === 'closed' ? ' (fermé, comme la source)' : ''}.`);
    }
    return;
  }
  if (!mirror) { console.log('pas de miroir : rien à faire'); return; }

  if (d.action === 'frozen-check') {
    const m = buildMirror(payload.issue, now, SRC);
    if (m.hash === mirror.hash) { console.log('contenu inchangé après nettoyage'); return; }
    if (DRY) { await notify(`Issue #${n} modifiée par ${d.editor} après approbation : miroir #${mirror.number} NON mis à jour.`); return; }
    try { await gh('POST', `/repos/${TRACKER}/issues/${mirror.number}/labels`, { labels: ['source-changed'] }); } catch (e) { console.log('label source-changed:', e.message); }
    await notify(`Issue #${n} modifiée par ${d.editor} après approbation : miroir #${mirror.number} NON mis à jour. Pour valider le nouveau texte, retire puis repose ${ctx.triggerLabel}.`);
    return;
  }
  if (d.action === 'close' || d.action === 'reopen') {
    const target = d.action === 'close' ? 'closed' : 'open';
    if (mirror.state === target) return;
    if (DRY) { await notify(`Issue #${n} ${d.action === 'close' ? 'fermée' : 'rouverte'} : miroir #${mirror.number} serait ${d.action === 'close' ? 'fermé' : 'rouvert'}.`); return; }
    await gh('PATCH', `/repos/${TRACKER}/issues/${mirror.number}`, { state: target });
    await notify(`Issue #${n} ${d.action === 'close' ? 'fermée' : 'rouverte'} : miroir #${mirror.number} ${d.action === 'close' ? 'fermé' : 'rouvert'}.`);
  }
}

main().catch(async (e) => { console.error('erreur:', e.message); await notify('Échec de la synchro : ' + e.message); process.exit(1); });
