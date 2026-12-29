#!/usr/bin/env node
// UX gate (nf-ux): a change that touches UI files needs a complete UX record, and every rule it names
// must exist in the app's UX rules file. Same script in the plugin, in ship-checks.sh, in the product
// repos' pre-push hook and in their CI (a pinned copy at scripts/nf-ux-gate.cjs).
//   node ux-gate.cjs [--base <ref>] [--files <file with one path per line>] [--today YYYY-MM-DD]
//                    [--ui-paths <globs>] [--ux-rules <path>]   (override the config keys, e.g. from CI inputs)
//   node ux-gate.cjs --critic-prompt <UX.md>   (the exact prompt for the fresh critic, and its critic_prompt hash)
//   node ux-gate.cjs --self-test
// Config (.planning/config.json): neonflower.ui_paths (JSON list or comma list of globs), neonflower.ux_rules (path),
// neonflower.approvers (names whose approved_by counts as the owner; default wojciech, owner).
// Exit 0 = pass or no UI change, 1 = blocked (each reason printed with its fix), 2 = cannot run.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const crypto = require('crypto');

// approved_by = who + a link to the decision card or thread, so a lane cannot approve by typing a name.
// Who counts as owner: neonflower.approvers (JSON list or comma list), default wojciech, owner.
const ownerRe = (names) => new RegExp(`^(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b.*https?:\\/\\/\\S+`, 'i');
const OWNER_DEFAULT = ['wojciech', 'owner'];
const EM = /^em\b.*https?:\/\/\S+/i;
const RECORD = /(^|-)UX\.md$/;

// A failed or cut read throws and ends in exit 2: node's default 1 MiB output limit once hid every overdue record of a big repo.
function gitOut(cwd, args) {
  try { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 << 20 }); } catch (e) {
    throw new Error(`cannot read the repo: git ${args.join(' ')} failed (${e.code || e.signal || `exit ${e.status}`})`);
  }
}
const git = (cwd, args) => gitOut(cwd, args).trim();
const oneLine = (s) => s.replace(/[\r\n]+/g, ' '); // a line break in a file name must not start a workflow command in the CI log
const list = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((s) => String(s).trim()).filter(Boolean);
function globRe(g) {
  if (g.endsWith('/')) g += '**';
  const re = g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '\u0001').replace(/\*\*/g, '\0').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')
    .replace(/\u0001/g, '(?:.*/)?').replace(/\0/g, '.*');
  return new RegExp(`^${re}$`, 's'); // s: a file name may hold a line break
}

// Content at the commit being checked (HEAD), so uncommitted edits cannot pass the gate; null = not in the commit, any other failure throws.
function read(root, f) {
  try { return gitOut(root, ['show', `HEAD:${f}`]); } catch (e) {
    if (gitOut(root, ['ls-tree', '-z', '--full-tree', 'HEAD', '--', f])) throw e;
    return null;
  }
}

function config(root) {
  const t = read(root, '.planning/config.json');
  if (t === null) return {};
  try { return JSON.parse(t)?.neonflower || {}; } catch { throw new Error('.planning/config.json at HEAD is not valid JSON'); }
}

function changedFiles(root, base, filesArg) {
  if (filesArg) return fs.readFileSync(filesArg, 'utf8').split(/\r?\n/).filter(Boolean); // no trim: a space can belong to the name
  if (!base) {
    for (const ref of ['origin/HEAD', 'origin/main', 'origin/master']) {
      try { base = git(root, ['merge-base', 'HEAD', ref]); break; } catch { /* next */ }
    }
  }
  if (!base) throw new Error('no base: pass --base <ref> or --files <list>');
  return gitOut(root, ['diff', '--name-only', '-z', `${base}...HEAD`]).split('\0').filter(Boolean);
}

// A record: frontmatter + "## Section" blocks; table rows as arrays of trimmed cells (header and --- rows dropped).
function parse(text) {
  text = text.replace(/\r/g, '');
  const fm = {}; let body = text;
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (m) {
    body = text.slice(m[0].length);
    for (const l of m[1].split('\n')) { const kv = l.match(/^(\w+):\s*(.*?)\s*(#.*)?$/); if (kv) fm[kv[1]] = kv[2]; }
  }
  const sec = {};
  let cur = null;
  for (const l of body.split('\n')) {
    const h = l.match(/^##\s+(\w+)/);
    if (h) { cur = h[1].toLowerCase(); sec[cur] = { text: '', rows: [] }; continue; }
    if (!cur) continue;
    sec[cur].text += l + '\n';
    if (/^\s*\|/.test(l) && !/^\s*\|[\s:|-]+\|\s*$/.test(l)) sec[cur].rows.push(l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
  }
  for (const s of Object.values(sec)) s.rows = s.rows.slice(1); // first row is the header
  return { fm, sec, m: !!m };
}
const empty = (s) => !s || !s.text.replace(/^\s*(none|-|n\/a)\s*$/gim, '').trim();
const ids = (t) => (t.match(/\bP-\d+\b/g) || []).map((i) => `P-${Number(i.slice(2))}`); // P-01 == P-1
const key = (rule, screen) => `${(ids(rule)[0] || rule).trim().toLowerCase()}|${screen.trim().toLowerCase()}`;

// Screen pairs: built screens can drift from the flow they claim to reuse when nobody
// puts the built screen next to the running one. So every Map row has a pair of committed shots from the running app,
// and a fresh critic gets only those pairs and the rules file, through the prompt below. critic_prompt (its hash, with the
// shots' blob ids) ties the critique to exactly these shots: new or changed shots need a new critic run.
const CHECKS = ['side', 'toolbar', 'header', 'action', 'ids']; // the owner's five checks, one ## Screens column each
const IMG = /\.(png|jpe?g|webp)$/i;
const CRITIC = `You review screenshot pairs of one product. You did not build these screens and know nothing else about them: do not read plans, specs or code. Read the app's rules file, then open every screenshot below. Each pair is a NEW screen and the closest EXISTING screen of the same kind, both from the running app.
For each pair answer five questions. Write "same", "pass" or "n.a." only when it holds; otherwise write "differs: <what>" or "fail: <what>".
- side: are the main area and the side or preview panel on the same side as in the existing screen?
- toolbar: is the toolbar the same height (same number of lines) as in the existing screen?
- header: is the header as dense as in the existing screen (same number of lines, no extra notes or hints)?
- action: does it have the same number of primary actions as the existing screen (at most one), styled and placed the same way?
- ids: is each identifier (file name, case number, person) shown once only on the screen?
Then list every other difference in container, element order, wording, or what opens by itself, as findings with an NN/g heuristic and severity 0-4.
Return: one row per pair | screen kind | new | existing | side | toolbar | header | action | ids |, then the findings table | screen | heuristic | severity | evidence | outcome |.`;
const cell = (c) => (c || '').replace(/`/g, '').trim();
const how = (r) => cell(r[r.length - 1]).split(/[\s:,;]/)[0].toLowerCase(); // "reuse, x" and "reuse; x" are reuse
const REUSE = /^(reuse|extend)\b/;
function criticPrompt(file, sec, rulesPath, blob) {
  const dir = path.posix.dirname(file);
  const at = (c) => (IMG.test(cell(c)) ? path.posix.join(dir, cell(c)) : null);
  const pairs = (sec.screens?.rows || []).map((r) => ({ kind: cell(r[0]), nw: at(r[1]), old: at(r[2]) }));
  const text = `${CRITIC}\n\nRules file: ${rulesPath}\nPairs (new | existing):\n${pairs.map((p) => `- ${p.kind}: ${p.nw} | ${p.old || 'none (new kind of screen: answer for the new screen alone)'}`).join('\n')}\n`;
  const blobs = pairs.map((p) => `${p.nw && blob(p.nw)}|${p.old && blob(p.old)}`).join('\n');
  return { text, pairs, hash: crypto.createHash('sha256').update(`${text}\n${blobs}`).digest('hex').slice(0, 12) };
}

function checkRecord(file, text, rules, ruleFileChanged, { blob = () => null, rulesPath = '', protoStates = [], owner = ownerRe(OWNER_DEFAULT) } = {}) {
  const OWNER = owner;
  const errs = []; const e = (msg) => errs.push(`${file}: ${msg}`);
  const { fm, sec, m } = parse(text);
  if (!m) return [`${file}: no frontmatter. Start the file with --- verdict/scope/critic/prototype --- (see nf-ux, UX.md format).`];
  const kind = (fm.scope || '').split(/\s+/)[0].toLowerCase();
  if (!['phase', 'quick', 'hotfix'].includes(kind)) e('scope must start with phase, quick or hotfix.');
  if (fm.verdict === 'none') {
    if (!fm.reason) e('verdict: none needs "reason: <why this UI diff changes nothing users see>".');
    return errs;
  }
  if (fm.verdict !== 'pass') return [...errs, `${file}: verdict is "${fm.verdict || ''}", not pass. Fix the fails (nf-ux check) and set verdict: pass.`];
  // critic: skipped is only for records that change nothing users see (verdict: none, returned above).
  if (fm.critic !== 'pass') e('needs critic: pass. A fresh critic sees the screen pairs (nf-ux critique); "skipped" is only for verdict: none.');
  if (kind !== 'phase' && fm.prototype === 'sync-needed') { // lanes cannot publish artifacts: the EM syncs by sync_due
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fm.sync_due || '')) e('prototype: sync-needed needs sync_due: YYYY-MM-DD (next working day).');
  } else if (fm.prototype !== 'synced') e(`prototype must be synced${kind !== 'phase' ? ' or sync-needed with sync_due' : ''} (owner rule: the one prototype is the source of truth).`);

  const exc = new Set(); // "rule-or-heuristic|screen" with an owner-approved exception
  for (const r of sec.exceptions?.rows || []) {
    if (OWNER.test(r[r.length - 1] || '')) exc.add(key(r[0] || '', r[1] || ''));
    else e(`exception "${r[0]} | ${r[1]}" needs approved_by: owner plus the link to the card (last column).`);
  }
  const check = sec.check?.rows || [];
  if (!check.length) e('## Check has no rows: check each changed screen against the app rules.');
  for (const r of check) if (r.some((c) => /^fail\b/i.test(c)) && !exc.has(key(r[0] || '', r[1] || ''))) e(`open fail: ${r.join(' | ')}. Fix it, or add an owner-approved row (same rule and screen) under ## Exceptions.`);
  for (const r of sec.critique?.rows || []) {
    const sev = Number((r[2] || '').match(/\d/)?.[0] || 0);
    if (sev >= 3 && !/^fixed\b/i.test(r[r.length - 1] || '') && !exc.has(key(r[1] || '', r[0] || ''))) e(`critic finding severity ${sev} not fixed: ${r.join(' | ')}.`);
  }
  // Flow match: every reuse / extend Map row needs a compared flow, and no unplanned difference.
  // A table keyed by its first column must not repeat a key: a second row would hide the first one's result.
  for (const [name, rows] of [['Screens', sec.screens?.rows], ['Flow match', sec.flow?.rows], ['Prototype match', sec.prototype?.rows]]) {
    const seen = new Set();
    for (const r of rows || []) { const k = cell(r[0]).toLowerCase(); if (seen.has(k)) e(`## ${name} has two rows for "${cell(r[0])}": one row per screen kind or state.`); seen.add(k); }
  }
  const flows = new Map((sec.flow?.rows || []).map((r) => [cell(r[0]).toLowerCase(), r]));
  for (const r of sec.map?.rows || []) {
    if (!REUSE.test(how(r))) continue;
    const f = flows.get(cell(r[0]).toLowerCase());
    if (!f) e(`## Flow match has no row for "${r[0]}" (${how(r)}): the critic compares the new flow with "${r[2] || 'the reference'}" step by step (nf-ux critique).`);
    else if (!/^(same|planned)\b/i.test(f[f.length - 1] || '') && !exc.has(key('flow', r[0] || ''))) e(`flow differs from the reference: ${f.join(' | ')}. Fix it, or add an owner-approved row (rule flow, screen "${r[0]}") under ## Exceptions.`);
  }
  // Prototype match (the prototype is the contract): every approved prototype state has a build shot next
  // to the prototype shot, and no difference the owner did not approve.
  if (protoStates.length) {
    const dir = path.posix.dirname(file);
    const pm = new Map((sec.prototype?.rows || []).map((r) => [cell(r[0]).toLowerCase(), r]));
    for (const st of protoStates) {
      const r = pm.get(st.toLowerCase());
      if (!r) { e(`## Prototype match has no row for state "${st}" ({NN}-PROTOTYPE.md ## States): shoot the build in that state next to the prototype shot.`); continue; }
      for (const [i, what] of [[1, 'prototype'], [2, 'build']]) {
        const f = IMG.test(cell(r[i])) ? path.posix.join(dir, cell(r[i])) : null;
        if (!f) e(`## Prototype match "${st}": the ${what} shot needs a .png/.jpg/.webp path (from the record's folder).`);
        else if (!blob(f)) e(`## Prototype match "${st}": ${f} is not committed.`);
      }
      if (cell(r[1]) && cell(r[1]) === cell(r[2])) e(`## Prototype match "${st}": prototype and build are the same file.`);
      if (!/^same\b/i.test(cell(r[r.length - 1])) && !exc.has(key('prototype', st))) e(`build differs from the prototype: ${r.join(' | ')}. Fix the build, or add an owner-approved row (rule prototype, screen "${st}") under ## Exceptions.`);
    }
  }
  const cp = criticPrompt(file, sec, rulesPath, blob);
  const rows = (sec.screens?.rows || []).map((r, i) => ({ r, p: cp.pairs[i] }));
  const pairs = new Map(rows.map((x) => [cell(x.r[0]).toLowerCase(), x])); // lookup only; every row is checked below
  if (!rows.length) e('## Screens has no rows: one pair of shots from the running app (new, closest existing) for each changed screen.');
  for (const r of sec.map?.rows || []) {
    if (!pairs.has(cell(r[0]).toLowerCase())) e(`## Screens has no pair for "${r[0]}" (${how(r)}): shot the built screen${/^none$/i.test(cell(r[2])) ? '' : ` and "${r[2] || 'the closest existing screen'}"`} in the running app.`);
    else if (REUSE.test(how(r)) && !pairs.get(cell(r[0]).toLowerCase()).p.old) e(`## Screens pair for "${r[0]}" has no existing screen: a ${how(r)} row needs a shot of "${r[2] || 'the screen it reuses'}".`);
  }
  for (const { r, p } of rows) {
    if (!p.nw) e(`## Screens "${r[0]}": the new screen needs a .png/.jpg/.webp shot (path from the record's folder).`);
    for (const f of [p.nw, p.old]) if (f && !blob(f)) e(`## Screens "${r[0]}": ${f} is not committed. Commit the shot so the owner and the critic see the same file.`);
    if (p.nw && p.nw === p.old) e(`## Screens "${r[0]}": new and existing are the same file.`);
    CHECKS.forEach((c, i) => {
      const v = cell(r[3 + i]);
      if (!v) e(`## Screens "${r[0]}": no critic answer for "${c}" (nf-ux critique).`);
      else if (!/^(same|pass|n\.?a\.?)\b/i.test(v) && !exc.has(key(c, r[0] || ''))) e(`## Screens "${r[0]}" ${c}: ${v}. Fix the screen and shoot it again, or add an owner-approved row (rule ${c}, screen "${r[0]}") under ## Exceptions.`);
    });
  }
  if (rows.length && fm.critic_prompt !== cp.hash) e(`critic_prompt is "${fm.critic_prompt || ''}", the current pairs give ${cp.hash}: run the fresh critic on \`node ux-gate.cjs --critic-prompt ${file}\` and set critic_prompt from its last line.`);
  for (const i of new Set(ids(text))) if (!rules.has(i)) e(`${i} is not in the app's UX rules file. Use an existing id, or record the new pattern there.`);
  const rec = sec.recorded?.rows || [];
  if (!empty(sec.proposals) && !rec.length && !/\brejected\b/i.test(sec.proposals.text)) e('## Proposals has a pattern, but ## Recorded is empty. Record it in the rules file (nf-ux record), or mark the proposal "rejected".');
  if (rec.length && !ruleFileChanged) e('## Recorded lists rules, but the rules file is not changed in this diff.');
  for (const r of rec) {
    const ch = (r[1] || '').toLowerCase(), by = r[2] || '';
    if (!['new', 'changed', 'clarified'].includes(ch)) e(`recorded "${r[0]}": change must be new, changed or clarified.`);
    else if (ch === 'clarified' ? !(OWNER.test(by) || EM.test(by)) : !OWNER.test(by)) e(`recorded "${r[0]}" (${ch}) needs approved_by: ${ch === 'clarified' ? 'owner or em' : 'owner'} plus the link to the decision card or thread.`);
  }
  return errs;
}

// States of the approved prototype next to a phase UX record ({NN}-PROTOTYPE.md, ## States, first column).
function protoStates(root, record) {
  const dir = path.posix.dirname(record), nn = path.basename(record).replace(/-?UX\.md$/, '');
  if (!nn) return [];
  const t = read(root, path.posix.join(dir, `${nn}-PROTOTYPE.md`));
  if (t === null || !/^status:\s*approved\b/m.test(t)) return [];
  return (parse(t).sec.states?.rows || []).map((r) => cell(r[0])).filter(Boolean);
}

const blobOf = (root) => (f) => { try { return git(root, ['rev-parse', '--verify', '-q', `HEAD:${f}`]); } catch { return null; } };

function run({ root, base, filesArg, today, uiPaths, uxRules }) {
  const cfg = config(root);
  if (uiPaths) cfg.ui_paths = uiPaths.trim().startsWith('[') ? JSON.parse(uiPaths) : uiPaths;
  if (uxRules) cfg.ux_rules = uxRules;
  const globs = list(cfg.ui_paths).map(globRe);
  if (!globs.length) return { code: 0, out: ['ux-gate: no neonflower.ui_paths in .planning/config.json, nothing to check.'] };
  const files = changedFiles(root, base, filesArg);
  const ui = files.filter((f) => globs.some((g) => g.test(f) || g.test(f.trim())) // trim: a padded line in a hand-made list
    && !RECORD.test(path.basename(f)));
  const rulesPath = cfg.ux_rules || '';
  const approvers = list(cfg.approvers);
  const owner = ownerRe(approvers.length ? approvers : OWNER_DEFAULT);
  const rulesChanged = !!rulesPath && files.some((f) => f.trim() === rulesPath);
  if (!ui.length && !rulesChanged) return { code: 0, out: [`ux-gate: no UI change in ${files.length} changed files.`] };
  const errs = [];
  let rules = new Set();
  const rulesText = read(root, rulesPath);
  if (rulesText !== null) rules = new Set(ids(rulesText.replace(/\r/g, '').split('\n').filter((l) => /^##\s+P-\d+/.test(l)).join('\n')));
  else {
    errs.push(`the app has no UX rules file${rulesPath ? ` at ${rulesPath}` : ' (set neonflower.ux_rules)'}.`);
  }
  const records = files.filter((f) => RECORD.test(path.basename(f)) && read(root, f) !== null);
  if (!records.length) {
    const what = ui.length ? `UI files changed (${ui.slice(0, 3).join(', ')}${ui.length > 3 ? ', …' : ''})` : `${rulesPath} changed`;
    errs.push(`${what} but no UX record in this diff. Write {NN}-UX.md in the phase folder or UX.md in the quick-task folder (skill nf-ux).`);
  }
  let recorded = 0;
  for (const f of records) {
    const text = read(root, f);
    recorded += parse(text).sec.recorded?.rows.length || 0;
    errs.push(...checkRecord(f, text, rules, rulesChanged, { blob: blobOf(root), rulesPath, protoStates: protoStates(root, f), owner }));
  }
  if (rulesChanged && !recorded) errs.push(`${rulesPath} changed, but no UX record in this diff lists the change under ## Recorded.`);
  // Hotfix prototype syncs that are overdue block the next UI change.
  const tracked = gitOut(root, ['ls-tree', '-r', '-z', '--full-tree', '--name-only', 'HEAD']).split('\0').filter((f) => RECORD.test(path.basename(f)));
  for (const f of tracked) {
    const { fm } = parse(read(root, f));
    if (fm.prototype === 'sync-needed' && fm.sync_due && fm.sync_due < today) errs.push(`${f}: prototype sync was due ${fm.sync_due}. Update the app prototype, then set prototype: synced.`);
  }
  if (errs.length) return { code: 1, out: ['ux-gate: BLOCKED', ...errs.map((x) => `- ${oneLine(x)}`)] };
  return { code: 0, out: [`ux-gate: ok (${ui.length} UI files, ${records.length} UX record${records.length === 1 ? '' : 's'}).`] };
}

function selfTest() {
  const os = require('os');
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'ux-gate-'));
  const w = (f, s) => { fs.mkdirSync(path.dirname(path.join(T, f)), { recursive: true }); fs.writeFileSync(path.join(T, f), s); };
  const commit = () => { git(T, ['add', '-A']); git(T, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'x']); };
  const fail = (m) => { console.error(`FAIL: ${m}`); process.exit(1); };
  const gate = (today = '2026-11-23') => run({ root: T, base: 'main', today });
  const expect = (code, what, re) => { const r = gate(); if (r.code !== code || (re && !re.test(r.out.join('\n')))) fail(`${what}\n${r.out.join('\n')}`); };
  git(T, ['init', '-q', '-b', 'main']);
  w('.planning/config.json', JSON.stringify({ neonflower: { ui_paths: ['src/ui/', 'lib/**/*.dart'], ux_rules: 'design/PATTERNS.md' } }));
  w('design/PATTERNS.md', '# Rules\n## P-01 Add menu\nstatus: stable\n## P-02 Settings page\nstatus: stable\n');
  w('README.md', 'x'); commit();
  git(T, ['switch', '-q', '-c', 'feat']);
  const PF = '.planning/phases/48-x/48-UX.md', QF = '.planning/quick/1-x/UX.md';
  for (const d of [PF, QF].map(path.dirname)) { w(`${d}/shots/new.png`, 'new'); w(`${d}/shots/old.png`, 'old'); }
  commit();
  const SCR = '## Screens\n| kind | new | existing | side | toolbar | header | action | ids |\n|---|---|---|---|---|---|---|---|\n| add menu | shots/new.png | `shots/old.png` | same | same | same | pass | pass |\n';
  // critic_prompt: AUTO = the hash of this record's pairs, as the fresh critic would have stamped it
  const stamp = (t, file) => t.replace('critic_prompt: AUTO', `critic_prompt: ${criticPrompt(file, parse(t).sec, 'design/PATTERNS.md', blobOf(T)).hash}`);
  const rec = (fm, extra = '', file = PF) => stamp(`---\n${fm}\n---\n## Frame\nclerk, add a source, monthly, desktop\n## Map\n| kind | rule | closest | how |\n|---|---|---|---|\n| add menu | P-01 | Members | reuse |\n## Proposals\nnone\n## Critique\n| screen | heuristic | severity | evidence | outcome |\n|---|---|---|---|---|\n| list | H4 | 2 | shot.png | fixed |\n## Flow match\n| kind | reference | steps | difference | result |\n|---|---|---|---|---|\n| add menu | Members add | open, pick, done | none | same |\n## Check\n| rule | screen | result | evidence |\n|---|---|---|---|\n| P-01 | list | pass | shot.png |\n${SCR}${extra}`, file);
  const PH = 'scope: phase 48\nverdict: pass\ncritic: pass\ncritic_prompt: AUTO\nprototype: synced';

  w('docs/x.md', 'x'); commit();
  expect(0, 'no UI change passes', /no UI change/);
  w('src/ui/list.tsx', 'x'); commit();
  expect(1, 'UI change without a record fails', /no UX record/);
  w('.planning/phases/48-x/48-UX.md', rec(PH)); commit();
  expect(0, 'complete phase record passes', /ok \(1 UI files, 1 UX record\)/);
  w('.planning/phases/48-x/48-UX.md', rec(PH.replace('critic: pass', 'critic: skipped'))); commit();
  expect(1, 'phase without the critic fails', /critic: pass/);
  const R = (from, to, extra = '') => { w('.planning/phases/48-x/48-UX.md', rec(PH).replace(from, to) + extra); commit(); };
  const EXC = (rule, screen, by) => `## Exceptions\n| rule | screen | why | approved_by |\n|---|---|---|---|\n| ${rule} | ${screen} | legal text | ${by} |\n`;
  const OWN = 'wojciech https://claude.ai/artifact/abc', EMA = 'em https://github.com/o/r/pull/1#c1';
  // Screen pairs and the fresh critic.
  R('| add menu | shots/new.png | `shots/old.png` | same | same | same | pass | pass |\n', '');
  expect(1, 'a reuse row without a screen pair blocks', /no pair for "add menu"/);
  R('`shots/old.png`', 'none');
  expect(1, 'a reuse row needs a shot of the existing screen', /has no existing screen/);
  w(PF, rec(PH).replace('| P-01 | Members | reuse |', '| P-01 | Members | reuse, same menu |').replace('`shots/old.png`', 'none')); commit();
  expect(1, '"reuse, x" is a reuse row too', /has no existing screen: a reuse row/);
  w(PF, rec(PH).replace('| P-01 | Members | reuse |', '| P-01 | Members | reuse; same menu |')); commit();
  expect(0, '"reuse; x" with an existing shot passes');
  w(PF, rec(PH).replace(/(\| add menu \| shots\/new\.png[^\n]*\n)/, '$1| add menu | shots/new.png | `shots/old.png` | differs: left | same | same | pass | pass |\n')); commit();
  expect(1, 'a second row for the same screen kind blocks', /two rows for "add menu"/);
  w(PF, rec(PH).replace('| same | same | same | pass | pass |', '| differs: left | same | same | pass | pass |').replace(/(\| add menu \| shots\/new\.png[^\n]*\n)/, '$1| add menu | shots/new.png | `shots/old.png` | same | same | same | pass | pass |\n')); commit();
  expect(1, 'a later same-kind row does not hide an earlier "differs"', /add menu" side: differs: left/);
  R('shots/new.png', 'shots/gone.png');
  expect(1, 'an uncommitted shot blocks', /gone\.png is not committed/);
  R('shots/new.png', '`shots/old.png`');
  expect(1, 'the same shot twice blocks', /same file/);
  R('| same | same | same | pass | pass |', '| differs: preview on the left | same | same | pass | pass |');
  expect(1, 'panel on the other side blocks', /side: differs: preview on the left/);
  R('| same | same | same | pass | pass |', '| same | differs: two lines | same | pass | pass |');
  expect(1, 'a taller toolbar blocks', /toolbar: differs/);
  R('| same | same | same | pass | pass |', '| same | same | differs: notes under the title | pass | pass |');
  expect(1, 'a denser header blocks', /header: differs/);
  R('| same | same | same | pass | pass |', '| same | same | same | fail: two primary buttons | pass |');
  expect(1, 'two primary actions block', /action: fail/);
  R('| same | same | same | pass | pass |', '| same | same | same | pass | fail: file name shown 4 times |');
  expect(1, 'a repeated identifier blocks', /ids: fail: file name shown 4 times/);
  R('| same | same | same | pass | pass |', '| same | same | same | pass | |');
  expect(1, 'a missing critic answer blocks', /no critic answer for "ids"/);
  R('| same | same | same | pass | pass |', '| same | differs: two lines | same | pass | pass |', EXC('toolbar', 'Add menu', OWN));
  expect(0, 'an owner exception for one check passes');
  w(PF, rec(PH.replace('AUTO', '0123456789ab'))); commit();
  expect(1, 'a critique of other shots blocks', /run the fresh critic/);
  w('.planning/phases/48-x/shots/new.png', 'new, shot again'); commit();
  expect(1, 'a new shot needs a new critic run', /critic_prompt is "/);
  w(PF, rec(PH)); commit();
  expect(0, 'a critic run on the current shots passes');
  w('.planning/phases/48-x/48-UX.md', rec(PH).replace(/\n## Map[\s\S]*?## Proposals/, '\n## Map\n## Proposals').replace(/\n## Screens[\s\S]*$/, '\n')); commit();
  expect(1, 'a record without pairs blocks', /## Screens has no rows/);
  R('| P-01 | list | pass |', '| P-01 | list | fail |');
  expect(1, 'open fail row blocks', /open fail/);
  R('| P-01 | list | pass |', '| P-01 | list | fail (contrast) |');
  expect(1, 'a fail with a note still blocks', /open fail/);
  R('| P-01 | list | pass |', '| P-01 | list | fail |', EXC('P-01', 'list', 'em https://x.y/1'));
  expect(1, 'exception approved by em does not count', /approved_by: owner/);
  R('| P-01 | list | pass |', '| P-01 | list | fail |', EXC('P-01', 'list', 'wojciech'));
  expect(1, 'owner approval without a link does not count', /link to the card/);
  R('| P-01 | list | pass |', '| P-01 | list | fail |', EXC('P-1', 'List', OWN));
  expect(0, 'owner-approved exception with a link passes (P-1 == P-01, screen case-insensitive)');
  // neonflower.approvers replaces the default owner names.
  R('| P-01 | list | pass |', '| P-01 | list | fail |', EXC('P-01', 'list', 'alice https://example.com/card'));
  expect(1, 'a name outside the default approvers does not count', /approved_by: owner/);
  const cfgFile = '.planning/config.json', cfg0 = fs.readFileSync(path.join(T, cfgFile), 'utf8');
  w(cfgFile, JSON.stringify({ neonflower: { ...JSON.parse(cfg0).neonflower, approvers: 'alice, bob' } })); commit();
  expect(0, 'a configured approver counts');
  R('| P-01 | list | pass |', '| P-01 | list | fail |', EXC('P-01', 'list', OWN));
  expect(1, 'the default name stops counting once approvers is set', /approved_by: owner/);
  w(cfgFile, cfg0); commit();
  R('| P-01 | list | pass |', '| P-01 | list | fail |', EXC('P-01', 'detail', OWN));
  expect(1, 'an exception for another screen does not count', /open fail/);
  R('| list | H4 | 2 | shot.png | fixed |', '| list | H4 | 3 | shot.png | later |');
  expect(1, 'unfixed severity 3 critic finding blocks', /severity 3/);
  R('| list | H4 | 2 | shot.png | fixed |', '| list | H4 | 3 | shot.png | not fixed |');
  expect(1, '"not fixed" is not fixed', /severity 3/);
  R('| list | H4 | 2 | shot.png | fixed |', '| list | H4 | 3 | shot.png | exception |', EXC('H4', 'list', OWN));
  expect(0, 'owner exception for a heuristic finding passes');
  R('| add menu | Members add | open, pick, done | none | same |', '');
  expect(1, 'a reuse row without a flow match blocks', /no row for "add menu"/);
  R('| none | same |', '| editor does not open | fail |');
  expect(1, 'an unplanned flow difference blocks', /flow differs/);
  R('| none | same |', '| editor does not open | differs |');
  expect(1, '"differs" from the critic blocks', /flow differs/);
  R('| none | same |', '| no format menu | planned |');
  expect(0, 'a planned difference passes');
  R('| none | same |', '| editor does not open | fail |', EXC('flow', 'Add menu', OWN));
  expect(0, 'owner exception for a flow difference passes');
  w('.planning/phases/48-x/48-UX.md', rec(PH).replace('| add menu | P-01 | Members | reuse |', '| add menu | P-01 | none | new |').replace('| add menu | Members add | open, pick, done | none | same |\n', '')); commit();
  expect(0, 'a "new" row needs no flow match');
  R('| P-01 | list | pass |', '| P-09 | list | pass |');
  expect(1, 'unknown rule id blocks', /P-9 is not in/);
  R('## Proposals\nnone', '## Proposals\nSource kind menu: Atlassian split button, GOV.UK. Pick: one Dodaj menu.');
  expect(1, 'proposal without a recorded rule blocks', /## Recorded is empty/);
  R('## Proposals\nnone', '## Proposals\nSource kind menu. Owner: rejected, keep P-01.');
  expect(0, 'a rejected proposal passes');
  w('design/PATTERNS.md', '# Rules\n## P-01 Add menu\n## P-02 Settings page\n## P-03 Source kinds\nstatus: trial\n');
  R('## Proposals\nnone', '## Proposals\nSource kind menu.', `## Recorded\n| rule | change | approved_by |\n|---|---|---|\n| P-03 | new | ${EMA} |\n`);
  expect(1, 'new rule approved by em blocks', /\(new\) needs approved_by: owner/);
  R('## Proposals\nnone', '## Proposals\nSource kind menu.', `## Recorded\n| rule | change | approved_by |\n|---|---|---|\n| P-03 | new | ${OWN} |\n| P-01 | clarified | ${EMA} |\n`);
  expect(0, 'new rule by owner and clarification by em pass (with links)');
  const RECD = `## Recorded\n| rule | change | approved_by |\n|---|---|---|\n| P-03 | new | ${OWN} |\n`; // this branch changed the rules file
  w('.planning/phases/48-x/48-UX.md', (rec(PH) + RECD).replace(/\n/g, '\r\n')); commit();
  expect(0, 'a CRLF record passes');
  w('.planning/phases/48-x/48-UX.md', rec(PH).replace('| P-01 | list | pass |', '| P-01 | list | fail |') + RECD);
  expect(0, 'an uncommitted edit is not what the gate checks (HEAD is)');
  commit();
  // Prototype match: an approved prototype with states needs a build shot per state.
  const PROTO = (status) => `---\nstatus: ${status}\n---\n## States\n| state | how | shots | extends |\n|---|---|---|---|\n| list empty | panel: empty | shots/p-empty.png | Members |\n`;
  w('.planning/phases/48-x/shots/p-empty.png', 'proto'); w('.planning/phases/48-x/shots/b-empty.png', 'build');
  w('.planning/phases/48-x/48-PROTOTYPE.md', PROTO('review')); w(PF, rec(PH) + RECD); commit();
  expect(0, 'a prototype in review asks for no prototype match');
  w('.planning/phases/48-x/48-PROTOTYPE.md', PROTO('approved')); commit();
  expect(1, 'an approved state without a build shot blocks', /no row for state "list empty"/);
  const PM = (res, b = 'shots/b-empty.png') => `## Prototype match\n| state | prototype | build | differences | result |\n|---|---|---|---|---|\n| list empty | shots/p-empty.png | ${b} | ${res === 'same' ? 'none' : 'editor does not open'} | ${res} |\n`;
  w(PF, rec(PH) + RECD + PM('same')); commit();
  expect(0, 'a matching build passes');
  w(PF, rec(PH) + RECD + PM('fail')); commit();
  expect(1, 'a build that differs blocks', /differs from the prototype/);
  w(PF, rec(PH) + RECD + PM('fail') + EXC('prototype', 'list empty', OWN)); commit();
  expect(0, 'an owner exception for the difference passes');
  w(PF, rec(PH) + RECD + PM('same', 'shots/gone.png')); commit();
  expect(1, 'an uncommitted build shot blocks', /gone\.png is not committed/);
  w(PF, rec(PH) + RECD + PM('same', 'shots/p-empty.png')); commit();
  expect(1, 'the prototype shot is not a build shot', /same file/);
  git(T, ['rm', '-q', '.planning/phases/48-x/48-PROTOTYPE.md']); w(PF, rec(PH) + RECD); commit();

  // Second branch: quick task and hotfix paths, rules-file edits.
  git(T, ['switch', '-q', 'main']); git(T, ['switch', '-q', '-c', 'quick']);
  w(`${path.dirname(QF)}/shots/new.png`, 'new'); w(`${path.dirname(QF)}/shots/old.png`, 'old');
  w('lib/main.dart', 'x'); commit();
  expect(1, 'lib/**/*.dart matches a file right under lib/', /lib\/main\.dart/);
  w('lib/screens/home.dart', 'x');
  w(QF, rec('scope: quick 1\nverdict: pass\ncritic: skipped\nprototype: synced', '', QF)); commit();
  expect(1, 'a quick task that changes the UI needs the critic', /critic: pass/);
  w(QF, rec('scope: quick 1\nverdict: pass\ncritic: pass\ncritic_prompt: AUTO\nprototype: sync-needed', '', QF)); commit();
  expect(1, 'sync-needed without sync_due blocks', /sync_due/);
  w('.planning/quick/1-x/UX.md', rec('scope: quick 1\nverdict: pass\ncritic: pass\ncritic_prompt: AUTO\nprototype: sync-needed\nsync_due: 2026-11-23', '', QF)); commit();
  expect(0, 'quick task may leave the prototype sync to the EM, due today');
  w('.planning/quick/1-x/UX.md', rec('scope: hotfix 2026-11-23\nverdict: pass\ncritic: pass\ncritic_prompt: AUTO\nprototype: sync-needed\nsync_due: 2026-11-24', '', QF)); commit();
  expect(0, 'hotfix may sync the prototype the next day');
  let r = gate('2026-11-25'); if (r.code !== 1 || !/sync was due 2026-11-24/.test(r.out.join('\n'))) fail(`overdue sync must block\n${r.out.join('\n')}`);
  w('.planning/quick/1-x/UX.md', '---\nscope: quick 1\nverdict: none\n---\n'); commit();
  expect(1, 'verdict none without a reason blocks', /reason/);
  w('.planning/quick/1-x/UX.md', '---\nscope: quick 1\nverdict: none\nreason: rename of a prop, same render\n---\n'); commit();
  expect(0, 'verdict none with a reason passes');
  git(T, ['switch', '-q', 'main']); git(T, ['switch', '-q', '-c', 'silent']);
  w('design/PATTERNS.md', '# Rules\n## P-01 Add menu, now with icons\n'); commit();
  expect(1, 'silent rules-file edit blocks', /no UX record/);
  // --files mode (CI): the list comes from the PR, not from git diff.
  w('files.txt', 'README.md\n');
  r = run({ root: T, filesArg: path.join(T, 'files.txt'), today: '2026-11-23' });
  if (r.code !== 0) fail(`--files with no UI path must pass\n${r.out.join('\n')}`);
  w('files.txt', 'other/ui/x.tsx\n');
  r = run({ root: T, filesArg: path.join(T, 'files.txt'), today: '2026-11-23', uiPaths: '["other/ui/"]', uxRules: 'design/PATTERNS.md' });
  if (r.code !== 1 || !/no UX record/.test(r.out.join('\n'))) fail(`--ui-paths must override the config\n${r.out.join('\n')}`);
  // A name in the list is taken as it is: a cut leading space made it another file (globs are trimmed, so ? stands for the space).
  for (const [name, text, globs] of [['leading space', ' ui/x.tsx\n', '["?ui/"]'], ['trailing space', 'other/ui/x.tsx \n', '["other/ui/*.tsx?"]'], ['CRLF', 'other/ui/x.tsx\r\n', '["other/ui/*.tsx"]'], ['padded line', '  other/ui/x.tsx\t\n', '["other/ui/*.tsx"]']]) {
    w('files.txt', text);
    r = run({ root: T, filesArg: path.join(T, 'files.txt'), today: '2026-11-23', uiPaths: globs });
    if (r.code !== 1 || !/no UX record/.test(r.out.join('\n'))) fail(`--files (${name}) must see the UI file\n${r.out.join('\n')}`);
  }
  // A long file list (over node's 1 MiB default): the overdue check still runs.
  git(T, ['switch', '-q', 'main']); git(T, ['switch', '-q', '-c', 'long']);
  const LF = '.planning/quick/2-x/UX.md', NONE = '---\nscope: quick 2\nverdict: none\nreason: same render\n---\n';
  w('.planning/quick/0-x/UX.md', `---\nscope: quick 0\nverdict: pass\nprototype: sync-needed\nsync_due: 2026-11-20\n---\n`); commit();
  git(T, ['branch', '-f', 'main', 'HEAD']);
  w('src/ui/list.tsx', 'y'); w(LF, NONE); commit();
  const blob = git(T, ['rev-parse', 'HEAD:README.md']);
  const long = Array.from({ length: 8000 }, (_, i) => `100644 ${blob}\tdata/${'x'.repeat(180)}/${i}\n`).join('');
  execFileSync('git', ['update-index', '--index-info'], { cwd: T, input: long });
  git(T, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'long']); // no add: the files exist only in the commit
  if (gitOut(T, ['ls-tree', '-r', '--name-only', 'HEAD']).length <= 1 << 20) fail('the long list must be over 1 MiB');
  expect(1, 'an overdue record in a repo with a long file list blocks', /0-x\/UX\.md: prototype sync was due 2026-11-20/);
  // A UI file with a non-ASCII name counts (git quotes such names without -z).
  git(T, ['reset', '-q', '--hard', 'main']);
  w('src/ui/Główny.tsx', 'x'); commit();
  expect(1, 'a UI file with a non-ASCII name needs a record', /no UX record/);
  git(T, ['reset', '-q', '--hard', 'main']);
  w('src/ui/a\n::error::b.tsx', 'x'); commit();
  expect(1, 'a UI file with a line break in its name needs a record', /no UX record/);
  if (/^::/m.test(gate().out.join('\n'))) fail('a file name must not start a line of the output');
  // A read that fails is exit 2 with the reason, never a pass.
  const cli = () => require('child_process').spawnSync(process.execPath, [__filename, '--base', 'main', '--today', '2026-11-23'], { cwd: T, encoding: 'utf8' });
  const broken = (what, re) => { const c = cli(); if (c.status !== 2 || !re.test(c.stderr)) fail(`${what}: want exit 2, got ${c.status}\n${c.stdout}${c.stderr}`); };
  w(cfgFile, '{ "neonflower": '); commit();
  broken('a config that is not JSON', /config\.json at HEAD is not valid JSON/);
  git(T, ['reset', '-q', '--hard', 'main']);
  w('src/ui/list.tsx', 'z'); w(LF, NONE); commit();
  const gone = (rev) => { const id = git(T, ['rev-parse', rev]); fs.rmSync(path.join(T, '.git/objects', id.slice(0, 2), id.slice(2))); };
  gone('HEAD:.planning/quick/0-x/UX.md');
  broken('an unreadable record', /cannot read the repo: git show HEAD:\.planning\/quick\/0-x\/UX\.md failed/);
  gone('HEAD:design');
  broken('an unreadable file list', /cannot read the repo: git /);
  fs.rmSync(T, { recursive: true, force: true });
  console.log('ux-gate self-test ok');
}

if (require.main === module) {
  const a = process.argv.slice(2);
  if (a.includes('--self-test')) selfTest();
  else if (a.includes('--critic-prompt')) try {
    const root = git(process.cwd(), ['rev-parse', '--show-toplevel']);
    const f = path.relative(root, path.resolve(a[a.indexOf('--critic-prompt') + 1] || '')).split(path.sep).join('/');
    const text = read(root, f);
    if (text === null) { console.error(`ux-gate: ${f} is not committed (the prompt is built from HEAD).`); process.exit(2); }
    const cp = criticPrompt(f, parse(text).sec, config(root).ux_rules || '', blobOf(root));
    console.log(`${cp.text}\ncritic_prompt: ${cp.hash}`);
  } catch (err) { console.error(`ux-gate: ${oneLine(err.message)}`); process.exit(2); } else {
    const opt = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
    let root;
    try { root = git(process.cwd(), ['rev-parse', '--show-toplevel']); } catch { console.error('ux-gate: not inside a git repo'); process.exit(2); }
    try {
      const r = run({ root, base: opt('--base'), filesArg: opt('--files'), today: opt('--today') || new Date().toISOString().slice(0, 10), uiPaths: opt('--ui-paths'), uxRules: opt('--ux-rules') });
      console[r.code ? 'error' : 'log'](r.out.join('\n'));
      process.exit(r.code);
    } catch (err) { console.error(`ux-gate: ${oneLine(err.message)}`); process.exit(2); }
  }
}
module.exports = { run, parse, checkRecord, criticPrompt };
