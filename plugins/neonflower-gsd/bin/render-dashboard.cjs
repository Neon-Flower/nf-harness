#!/usr/bin/env node
'use strict';
// Neon Flower phase dashboard: renders <project>/.claude/visuals/gsd-dashboard.html from .planning/.
// Node stdlib only. gsd-tools is used when available; every input degrades to a note, never a crash.
// Usage: render-dashboard.cjs [--cwd <dir>] [--phase <N>] [--out <file>] [--json] [--hook] [--mark-published] [--self-test]
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');
const crypto = require('crypto');

const gsdTools = () => process.env.GSD_TOOLS || path.join(os.homedir(), '.claude', 'gsd-core', 'bin', 'gsd-tools.cjs');
const DEBOUNCE_MS = 2000;

// ---------- small helpers ----------
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function readText(f) { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } }
function exists(f) { try { fs.accessSync(f); return true; } catch { return false; } }
function pad2(n) { const s = String(n); return s.length < 2 ? '0' + s : s; }
function unquote(v) { v = v.trim(); if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1); return v; }
function scalar(v) { v = unquote(v); if (v === 'true') return true; if (v === 'false') return false; if (/^\[.*\]$/.test(v)) return v.slice(1, -1).split(',').map(x => unquote(x)).filter(Boolean); return v; }

// Flat YAML frontmatter reader: scalars, inline arrays, block lists of scalars or one-level objects, one-level maps.
function frontmatter(text) {
  const out = {};
  if (!text || !text.startsWith('---')) return out;
  const end = text.indexOf('\n---', 3);
  if (end < 0) return out;
  const lines = text.slice(4, end).split('\n');
  let key = null, mode = null, cur = null;
  for (const raw of lines) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const indent = raw.match(/^ */)[0].length;
    const line = raw.trim();
    if (indent === 0) {
      const m = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
      if (!m) continue;
      key = m[1]; cur = null;
      if (m[2] === '') { out[key] = null; mode = 'block'; } else { out[key] = scalar(m[2]); mode = null; }
      continue;
    }
    if (!key || mode !== 'block') continue;
    if (line.startsWith('- ')) {
      if (!Array.isArray(out[key])) out[key] = [];
      const item = line.slice(2);
      const om = item.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
      if (om && !item.startsWith('"')) { cur = {}; cur[om[1]] = om[2] === '' ? null : scalar(om[2]); out[key].push(cur); }
      else { cur = null; out[key].push(scalar(item)); }
      continue;
    }
    const km = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!km) continue;
    if (cur && Array.isArray(out[key])) { cur[km[1]] = km[2] === '' ? null : scalar(km[2]); }
    else { if (out[key] === null) out[key] = {}; if (out[key] && !Array.isArray(out[key])) out[key][km[1]] = km[2] === '' ? null : scalar(km[2]); }
  }
  return out;
}

function gsd(args, cwd) {
  const tools = gsdTools();
  if (!exists(tools)) return { error: 'gsd-tools not found at ' + tools };
  const r = spawnSync(process.execPath, [tools, ...args, '--cwd', cwd], { encoding: 'utf8', timeout: 15000 });
  const out = (r.stdout || '').trim();
  const start = out.indexOf('{');
  if (r.status !== 0 || start < 0) {
    const err = ((r.stderr || '') + '\n' + out).split('\n').map(s => s.trim()).filter(s => s && !s.includes('warning:'))[0] || ('exit ' + r.status);
    return { error: args.join(' ') + ': ' + err };
  }
  try { const j = JSON.parse(out.slice(start)); if (j && typeof j.error === 'string' && Object.keys(j).length <= 2) return { error: args.join(' ') + ': ' + j.error }; return j; } catch (e) { return { error: args.join(' ') + ': unparseable output' }; }
}

// ---------- model ----------
function findPhaseDirByFiles(cwd, n) {
  const roots = [path.join(cwd, '.planning', 'phases')];
  const ws = path.join(cwd, '.planning', 'workstreams');
  if (exists(ws)) for (const w of fs.readdirSync(ws)) roots.push(path.join(ws, w, 'phases'));
  const want = pad2(n);
  for (const root of roots) {
    if (!exists(root)) continue;
    const hit = fs.readdirSync(root).find(d => d.startsWith(want + '-'));
    if (hit) return path.join(root, hit);
  }
  return null;
}
function latestPhaseByFiles(cwd) {
  const root = path.join(cwd, '.planning', 'phases');
  if (!exists(root)) return null;
  const nums = fs.readdirSync(root).map(d => parseInt(d, 10)).filter(Number.isFinite);
  return nums.length ? String(Math.max(...nums)) : null;
}
function roadmapByFiles(cwd, n) {
  const t = readText(path.join(cwd, '.planning', 'ROADMAP.md')) || '';
  const re = new RegExp('^#{2,4} Phase ' + Number(n) + ':\\s*(.*)$', 'm');
  const m = t.match(re);
  if (!m) return {};
  const sec = t.slice(m.index).split(/\n#{2,4} Phase /)[0];
  const goal = (sec.match(/\*\*Goal\*\*:\s*(.*)/) || [])[1] || '';
  const sc = []; const scm = sec.match(/\*\*Success Criteria\*\*[^\n]*\n([\s\S]*?)(?:\n\*\*|\n\n#|$)/);
  if (scm) for (const l of scm[1].split('\n')) { const im = l.match(/^\s*\d+\.\s+(.*)$/); if (im) sc.push(im[1]); }
  return { phase_name: m[1].trim(), goal, success_criteria: sc };
}
function plansByFiles(phaseDir, nn) {
  if (!phaseDir) return [];
  return fs.readdirSync(phaseDir).filter(f => /-PLAN\.md$/.test(f)).sort().map(f => {
    const fm = frontmatter(readText(path.join(phaseDir, f)) || '');
    const id = f.replace(/-PLAN\.md$/, '');
    return { id, wave: Number(fm.wave) || 1, depends_on: Array.isArray(fm.depends_on) ? fm.depends_on : [], autonomous: fm.autonomous !== false, gap_closure: fm.gap_closure === true, objective: '', task_count: null, has_summary: exists(path.join(phaseDir, id + '-SUMMARY.md')), halted: false, blocked_by: [] };
  });
}
function parseUat(text) {
  const fm = frontmatter(text || '');
  const body = text || '';
  const cur = (body.match(/## Current Test\n([\s\S]*?)(?:\n## |$)/) || [])[1] || '';
  const awaiting = /awaiting/i.test(cur) || (cur.trim() && !/testing complete|none/i.test(cur));
  const tests = [];
  const parts = body.split(/\n### (?=\d+\. )/).slice(1);
  for (const p of parts) {
    const head = p.split('\n')[0];
    const g = v => ((p.match(new RegExp('^' + v + ':\\s*(.*)$', 'm')) || [])[1] || '').trim();
    tests.push({ name: head.replace(/^\d+\.\s*/, ''), result: g('result') || 'pending', severity: g('severity'), reported: unquote(g('reported')) });
  }
  const curName = (cur.match(/^name:\s*(.*)$/m) || [])[1];
  return { status: fm.status || null, awaiting: !!awaiting, current: (curName || cur.trim()).slice(0, 240), tests };
}
function checkpointsOf(planText) {
  const out = []; const re = /<task[^>]*type="checkpoint:(human-action|human-verify|decision)"[^>]*>([\s\S]*?)<\/task>/g; let m;
  while ((m = re.exec(planText || ''))) { const name = (m[2].match(/<name>([^<]*)<\/name>/) || [])[1] || m[1]; out.push({ type: m[1], name: name.trim() }); }
  return out;
}
function readConfig(cwd) { try { return JSON.parse(readText(path.join(cwd, '.planning', 'config.json')) || '{}'); } catch { return {}; } }

function buildModel(cwd, phaseArg) {
  const notes = [];
  const snap = gsd(['state-snapshot'], cwd); if (snap.error) notes.push(snap.error);
  const n = phaseArg || snap.current_phase || latestPhaseByFiles(cwd);
  const cfg = readConfig(cwd);
  // GSD resolves --ws > GSD_WORKSTREAM > stored pointer; `workstream get` reports only the pointer
  const ws = process.env.GSD_WORKSTREAM ? null : gsd(['workstream', 'get'], cwd);
  const workstream = process.env.GSD_WORKSTREAM || ((ws && !ws.error && ws.mode === 'workstream' && ws.active) ? ws.active : null);
  const gapRounds = Number((cfg.neonflower || {})['gap_rounds'] ?? 1);
  const m = { workstream, project: path.basename(cwd), generated: new Date().toISOString(), milestone: snap.milestone_version || snap.milestone || '', phase: n, status: snap.status || '', lastActivity: snap.last_activity_desc || snap.last_activity || '', blockers: Array.isArray(snap.blockers) ? snap.blockers : [], decided: [], needs: [], notes, goal: '', criteria: [], phaseName: '', gapPlansTotal: 0, gapDecision: null, gapRounds, gapRoundsExecuted: 0, plans: [], tabs: {} };
  if (!n) { notes.push('no phase found'); return m; }
  const fp = gsd(['find-phase', String(n)], cwd);
  let phaseDir = fp.found && fp.directory ? path.join(cwd, fp.directory) : findPhaseDirByFiles(cwd, n);
  if (fp.error) notes.push(fp.error);
  const nn = (fp.phase_number || pad2(n));
  const rp = gsd(['roadmap', 'get-phase', String(n)], cwd); if (rp.error) notes.push(rp.error);
  const road = rp.found ? rp : roadmapByFiles(cwd, n);
  m.phaseName = road.phase_name || fp.phase_name || snap.current_phase_name || '';
  m.goal = road.goal || ''; m.criteria = road.success_criteria || [];
  const pi = gsd(['phase-plan-index', String(n)], cwd); if (pi.error && !phaseDir) notes.push(pi.error);
  m.plans = Array.isArray(pi.plans) && pi.plans.length ? pi.plans : plansByFiles(phaseDir, nn);
  if (!pi.error && !(Array.isArray(pi.plans) && pi.plans.length) && m.plans.length) notes.push('plan index empty, read plan files');
  const file = suffix => phaseDir ? readText(path.join(phaseDir, nn + '-' + suffix)) : null;
  const ver = frontmatter(file('VERIFICATION.md') || ''); const uatText = file('UAT.md'); const uat = uatText ? parseUat(uatText) : null;
  const val = frontmatter(file('VALIDATION.md') || ''); const disc = frontmatter(file('DISCOVERY.md') || ''); const gapDec = frontmatter(file('GAP-DECISION.md') || '');
  const ctxText = file('CONTEXT.md'); const ctx = frontmatter(ctxText || '');
  const openQ = []; if (ctxText) { const q = ctxText.match(/## Open Questions\n([\s\S]*?)(?:\n## |$)/); if (q) for (const l of q[1].split('\n')) if (/^\s*[-*]\s+/.test(l)) openQ.push(l.replace(/^\s*[-*]\s+/, '')); }
  if (Array.isArray(disc.open_questions)) openQ.push(...disc.open_questions);
  // per plan: summary decisions, checkpoints
  for (const p of m.plans) {
    if (!phaseDir) break;
    const sum = p.has_summary ? frontmatter(readText(path.join(phaseDir, p.id + '-SUMMARY.md')) || '') : null;
    p.summary_status = sum ? (sum.status || 'complete') : null;
    const decs = sum ? (sum.decisions || sum['key-decisions'] || []) : [];
    if (Array.isArray(decs)) for (const d of decs) m.decided.push({ from: p.id, text: typeof d === 'string' ? d : JSON.stringify(d) });
    p.checkpoints = checkpointsOf(readText(path.join(phaseDir, p.id + '-PLAN.md')));
  }
  if (Array.isArray(snap.decisions)) for (const d of snap.decisions) m.decided.push({ from: 'STATE', text: typeof d === 'string' ? d : JSON.stringify(d) });
  for (const o of (Array.isArray(ver.overrides) ? ver.overrides : [])) m.decided.push({ from: 'override', text: (o.must_have || '') + ' – ' + (o.reason || '') });
  // gap budget
  const gapPlans = m.plans.filter(p => p.gap_closure);
  m.gapPlansTotal = gapPlans.length;
  m.gapRoundsKnown = ver.nf_rounds_executed != null;  // older reports carry no counter: show a lower bound
  m.gapRoundsExecuted = m.gapRoundsKnown ? Number(ver.nf_rounds_executed) : (gapPlans.some(p => p.has_summary) ? 1 : 0);
  m.gapDecision = gapDec.decision || null;
  // needs you
  const need = (level, text, where) => m.needs.push({ level, text, where });
  for (const b of m.blockers) need('red', typeof b === 'string' ? b : JSON.stringify(b), 'STATE');
  if (uat && uat.awaiting) need('red', 'UAT is waiting for your answer: ' + (uat.current || 'current test'), 'UAT');
  if (uat && uat.status !== 'complete') for (const t of uat.tests) { if (t.result === 'issue') need(t.severity === 'minor' || t.severity === 'cosmetic' ? 'amber' : 'red', 'UAT issue (' + (t.severity || 'severity?') + '): ' + t.name, 'UAT'); else if (t.result === 'pending') need('amber', 'UAT test not run yet: ' + t.name, 'UAT'); }
  if (ver.status === 'human_needed') need('red', 'Verification needs a human check', 'VERIFICATION');
  if (ver.status === 'gaps_found') need('red', 'Verification found gaps: ' + (Array.isArray(ver.gaps) ? ver.gaps.length : '?'), 'VERIFICATION');
  if (ver.status === 'gaps_found' && m.gapRoundsExecuted >= m.gapRounds && !m.gapDecision) need('red', 'Gap budget used (' + m.gapRoundsExecuted + '/' + m.gapRounds + '): decide ship / one more round / cut scope', 'GAP-DECISION');
  for (const p of m.plans) { if (p.halted) need('red', 'Plan ' + p.id + ' stopped for you', 'EXECUTE'); if (!p.has_summary && Array.isArray(p.checkpoints)) for (const c of p.checkpoints) need('amber', 'Plan ' + p.id + ' will stop for you: ' + c.name + ' (' + c.type + ')', 'PLAN'); }
  if (disc.decision === 'defer' || disc.proceed === 'no') need('amber', 'Discovery says ' + (disc.decision || 'do not proceed') + ' – confirm or change', 'DISCOVERY');
  for (const q of openQ) need('amber', 'Open question: ' + q, 'DISCOVERY');
  if (snap.session && snap.session.resume_file && snap.session.resume_file !== 'None') need('info', 'Resume file: ' + snap.session.resume_file, 'SESSION');
  m.tabs = { discover: { discussed: !!ctxText, ctxStatus: ctx.status || null, disc, openQ }, plan: { validation: val.status || null, nyquist: val.nyquist_compliant ?? null }, verify: { ver, uat } };
  return m;
}

// ---------- html ----------
const CSS = `:root{--bg:#fff;--fg:#1b1b1f;--muted:#5b5f6b;--line:#d9dbe1;--card:#f6f7f9;--acc:#1f6feb;--soft:#eef3ff;--g:#dcfce7;--gt:#14532d;--a:#fef3c7;--at:#713f12;--r:#fee2e2;--rt:#7f1d1d;--grey:#9aa0ab}
@media(prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#101216;--fg:#e6e7eb;--muted:#9aa0ab;--line:#2a2e36;--card:#181b21;--acc:#6ea8fe;--soft:#1a2233;--g:#14432a;--gt:#bbf7d0;--a:#4a3a0f;--at:#fde68a;--r:#4a1d1d;--rt:#fecaca;--grey:#6b7280}}
:root[data-theme="dark"]{--bg:#101216;--fg:#e6e7eb;--muted:#9aa0ab;--line:#2a2e36;--card:#181b21;--acc:#6ea8fe;--soft:#1a2233;--g:#14432a;--gt:#bbf7d0;--a:#4a3a0f;--at:#fde68a;--r:#4a1d1d;--rt:#fecaca;--grey:#6b7280}
body{margin:0;padding:16px;background:var(--bg);color:var(--fg);font:15px/1.45 -apple-system,Segoe UI,Roboto,sans-serif}main{max-width:1040px;margin:0 auto}
h1{font-size:20px;margin:0 0 4px}h2{font-size:16px;margin:18px 0 8px}.muted{color:var(--muted)}.small{font-size:13px}
.pill{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;font-weight:600;border:1px solid var(--line)}.pg{background:var(--g);color:var(--gt)}.pa{background:var(--a);color:var(--at)}.pr{background:var(--r);color:var(--rt)}.px{background:var(--card);color:var(--muted)}
.action{border:2px solid var(--acc);background:var(--soft);border-radius:10px;padding:10px 14px;margin:12px 0}.action.ok{border-color:var(--gt);background:var(--g);color:var(--gt)}
.action ul{margin:6px 0 0;padding-left:18px}.action li.red::marker{color:#c62828}.action li.amber::marker{color:#b7791f}
nav{display:flex;gap:6px;margin:14px 0;border-bottom:1px solid var(--line)}nav button{background:none;border:0;border-bottom:3px solid transparent;padding:8px 12px;font:inherit;color:var(--muted);cursor:pointer}nav button.on{color:var(--fg);border-bottom-color:var(--acc);font-weight:600}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin:6px 0}.waves{display:flex;gap:10px;overflow-x:auto}.wave{min-width:220px;flex:1}
.plan{border-left:4px solid var(--grey);padding-left:8px;margin:6px 0}.plan.done{border-left-color:#2e7d32}.plan.part{border-left-color:#b7791f}.plan.bad{border-left-color:#c62828}
.bar{height:10px;background:var(--line);border-radius:5px;overflow:hidden}.bar i{display:block;height:100%;background:var(--acc)}
table{border-collapse:collapse;width:100%;font-size:14px}td,th{border-bottom:1px solid var(--line);padding:5px 6px;text-align:left;vertical-align:top}
.meter{display:flex;gap:4px;align-items:center}.meter b{display:inline-block;width:18px;height:10px;border-radius:3px;background:var(--line)}.meter b.used{background:#b7791f}.meter b.over{background:#c62828}`;
const JS = `const T=[...document.querySelectorAll('nav button')],S=[...document.querySelectorAll('main > section')];function show(id){T.forEach(b=>b.classList.toggle('on',b.dataset.t===id));S.forEach(s=>s.hidden=s.id!==id);try{localStorage.setItem('nf-tab',id)}catch(e){}}
T.forEach(b=>b.onclick=()=>show(b.dataset.t));let t='discover';try{t=localStorage.getItem('nf-tab')||t}catch(e){}if(!S.some(s=>s.id===t))t='discover';show(t);`;

function pill(txt, cls) { return `<span class="pill ${cls}">${esc(txt)}</span>`; }
function statusPill(s) { const v = String(s || '').toLowerCase(); if (!v) return pill('none', 'px'); if (/passed|complete|validated|build|executed/.test(v)) return pill(s, 'pg'); if (/gaps|fail|halt|block|skip|defer/.test(v)) return pill(s, 'pr'); return pill(s, 'pa'); }
function li(items, cls) { items = Array.isArray(items) ? items : []; return items.length ? '<ul>' + items.map(i => `<li class="${cls ? cls(i) : ''}">${esc(typeof i === 'string' ? i : i.text)}</li>`).join('') + '</ul>' : '<p class="muted small">None</p>'; }

function renderHtml(m) {
  const needs = m.needs.filter(n => n.level !== 'info'); const info = m.needs.filter(n => n.level === 'info');
  const refresh = (/executing|testing|verifying/i.test(m.status) || (m.tabs.verify && m.tabs.verify.uat && m.tabs.verify.uat.awaiting)) ? 15 : 60;
  const done = m.plans.filter(p => p.has_summary).length, total = m.plans.length, pct = total ? Math.round(100 * done / total) : 0;
  const waves = {}; for (const p of m.plans) (waves[p.wave || 1] = waves[p.wave || 1] || []).push(p);
  const planCard = p => { const cls = p.halted || (p.blocked_by && p.blocked_by.length && !p.has_summary) ? 'bad' : p.has_summary ? (p.summary_status && p.summary_status !== 'complete' ? 'part' : 'done') : ''; const tags = [];
    if (p.gap_closure) tags.push(pill('gap fix', 'pa')); if (p.halted) tags.push(pill('halted', 'pr')); if (!p.autonomous || (p.checkpoints || []).length) tags.push(pill('stops for you', 'pa'));
    return `<div class="plan ${cls}"><b>${esc(p.id)}</b> ${tags.join(' ')}<div class="small">${esc(p.objective || '')}</div><div class="small muted">${p.task_count != null ? p.task_count + ' tasks · ' : ''}${p.has_summary ? 'done' : 'pending'}${p.depends_on && p.depends_on.length ? ' · after ' + esc(p.depends_on.join(', ')) : ''}${(p.checkpoints || []).map(c => ' · ' + esc(c.name)).join('')}</div></div>`; };
  const v = m.tabs.verify || {}; const ver = v.ver || {}; const uat = v.uat; const d = (m.tabs.discover || {}).disc || {};
  const gapMeter = `<div class="meter">${Array.from({ length: Math.max(m.gapRounds, m.gapRoundsExecuted, 1) }, (_, i) => `<b class="${i < m.gapRoundsExecuted ? (i >= m.gapRounds ? 'over' : 'used') : ''}"></b>`).join('')}<span class="small muted">gap rounds ${m.gapRoundsKnown || !m.gapRoundsExecuted ? '' : '≥'}${m.gapRoundsExecuted}/${m.gapRounds}${m.gapDecision ? ' · decided: ' + esc(m.gapDecision) : ''} · ${m.gapPlansTotal} gap plans</span></div>`;
  const gaps = Array.isArray(ver.gaps) ? ver.gaps : [];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="${refresh}"><title>GSD ${esc(m.project)}${m.workstream ? ' / ' + esc(m.workstream) : ''} phase ${esc(m.phase)}</title><style>${CSS}</style></head><body><main>
<h1>${esc(m.project)}${m.workstream ? ' · ' + pill('workstream ' + m.workstream, 'pa') : ''} · Phase ${esc(m.phase)}${m.phaseName ? ': ' + esc(m.phaseName) : ''}</h1>
<div class="small muted">${esc(m.milestone)} · ${statusPill(m.status || 'unknown')} · ${esc(m.lastActivity)} · rendered ${esc(m.generated.replace('T', ' ').slice(0, 16))} · refresh ${refresh}s</div>
<div class="action${needs.length ? '' : ' ok'}"><b>${needs.length ? 'Needs you (' + needs.length + ')' : 'Nothing needs you'}</b>${needs.length ? li(needs, n => n.level) : ''}${info.length ? '<div class="small muted">' + info.map(i => esc(i.text)).join(' · ') + '</div>' : ''}</div>
<nav><button data-t="discover">Discover</button><button data-t="plan">Plan</button><button data-t="execute">Execute</button><button data-t="verify">Verify</button></nav>
<section id="discover"><h2>Goal</h2><p>${esc(m.goal) || '<span class="muted">no roadmap goal found</span>'}</p><h2>Success criteria</h2>${li(m.criteria)}
<h2>Discovery</h2>${d.decision ? `<div class="card">${statusPill(d.decision)} ${d.confidence ? pill('confidence ' + d.confidence, 'px') : ''} ${d.effort ? pill('effort ' + d.effort, 'px') : ''} ${d.door ? pill(d.door + ' door', 'px') : ''}<p><b>Value:</b> ${esc(d.user_value || '')}<br><b>Simplest version:</b> ${esc(d.simplest_version || '')}<br><b>Frontier:</b> ${esc(d.frontier_note || '')}</p>${Array.isArray(d.options) && d.options.length ? '<table><tr><th>Option</th><th>Effort</th><th>Value</th><th>Undo</th></tr>' + d.options.map(o => `<tr><td>${esc(o.name)}</td><td>${esc(o.effort)}</td><td>${esc(o.value)}</td><td>${esc(o.undo)}</td></tr>`).join('') + '</table>' : ''}</div>` : '<p class="muted small">No discovery yet</p>'}
<h2>Discussion</h2><p class="small">${m.tabs.discover && m.tabs.discover.discussed ? 'Context written' + (m.tabs.discover.ctxStatus ? ' · ' + esc(m.tabs.discover.ctxStatus) : '') : '<span class="muted">Not discussed yet</span>'}</p>${li((m.tabs.discover || {}).openQ || [])}</section>
<section id="plan" hidden><p class="small">${total} plans · validation ${statusPill(m.tabs.plan && m.tabs.plan.validation)}</p>${total ? '<div class="waves">' + Object.keys(waves).sort((a, b) => a - b).map(w => `<div class="wave"><h2>Wave ${esc(w)}</h2>${waves[w].map(planCard).join('')}</div>`).join('') + '</div>' : '<p class="muted">Not planned yet</p>'}</section>
<section id="execute" hidden><p class="small">${done}/${total} plans done (${pct}%)</p><div class="bar"><i style="width:${pct}%"></i></div>${m.plans.map(planCard).join('') || '<p class="muted">Nothing to execute yet</p>'}<h2>Decided for you${m.decided.length > 15 ? ' (latest 15 of ' + m.decided.length + ')' : ''}</h2>${li(m.decided.slice(-15).map(x => x.from + ': ' + x.text))}<h2>Blockers</h2>${li(m.blockers.map(b => typeof b === 'string' ? b : JSON.stringify(b)))}</section>
<section id="verify" hidden><h2>Verification</h2><div class="card">${statusPill(ver.status || 'not run')} ${ver.score ? pill(ver.score, 'px') : ''} ${ver.overrides_applied ? pill(ver.overrides_applied + ' overrides', 'pa') : ''}${gapMeter}${gaps.length ? '<table><tr><th>Gap</th><th>Status</th><th>Why</th></tr>' + gaps.map(g => `<tr><td>${esc(g.truth || g.text || '')}</td><td>${statusPill(g.status)}</td><td class="small">${esc(String(g.reason || '').slice(0, 200))}</td></tr>`).join('') + '</table>' : ''}</div>
<h2>UAT</h2>${uat ? `<div class="card">${statusPill(uat.status || '')}${uat.awaiting ? ' ' + pill('awaiting you', 'pr') : ''}${uat.tests.length ? '<table><tr><th>#</th><th>Test</th><th>Result</th><th>Severity</th><th>Note</th></tr>' + uat.tests.map((t, i) => `<tr><td>${i + 1}</td><td>${esc(t.name)}</td><td>${statusPill(t.result)}</td><td>${esc(t.severity)}</td><td class="small">${esc(t.reported.slice(0, 160))}</td></tr>`).join('') + '</table>' : ''}</div>` : '<p class="muted small">No UAT yet</p>'}
${m.notes.length ? '<p class="small muted">unavailable: ' + m.notes.map(esc).join(' · ') + '</p>' : ''}</section>
</main><script>${JS}</script></body></html>`;
}


// ---------- lane rows (for the remote dashboard artifact) ----------
// One JSON array per project lane. Every row has the same columns; `kind` says which part it is.
function repoName(cwd) {
  const r = spawnSync('git', ['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' });
  const dir = (r.stdout || '').trim();
  return dir ? path.basename(path.dirname(dir)) : path.basename(cwd);
}
function laneId(cwd, ws) { return (repoName(cwd) + '--' + (ws || 'main')).replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 64); }
function laneRows(m, cwd) {
  const cols = ['kind', 'key', 'project', 'workstream', 'phase', 'phase_name', 'status', 'plans_done', 'plans_total', 'gap_rounds', 'gap_budget', 'gap_plans', 'needs_count', 'verify', 'uat', 'discovery', 'level', 'text', 'where', 'wave', 'done', 'gap', 'updated'];
  const row = o => Object.fromEntries(cols.map(c => [c, o[c] === undefined ? null : o[c]]));
  const v = (m.tabs.verify || {}); const needs = m.needs.filter(n => n.level !== 'info');
  const rows = [row({ kind: 'lane', key: 'lane', project: repoName(cwd), workstream: m.workstream || 'main', phase: m.phase ? String(m.phase) : null, phase_name: m.phaseName || null, status: m.status || null,
    plans_done: m.plans.filter(p => p.has_summary).length, plans_total: m.plans.length, gap_rounds: m.gapRoundsExecuted, gap_budget: m.gapRounds, gap_plans: m.gapPlansTotal, needs_count: needs.length,
    verify: (v.ver && v.ver.status) || null, uat: (v.uat && v.uat.status) || null, discovery: ((m.tabs.discover || {}).disc || {}).decision || null, updated: m.generated })];
  needs.slice(0, 20).forEach((n, i) => rows.push(row({ kind: 'need', key: 'need-' + (i + 1), level: n.level, text: n.text.slice(0, 240), where: n.where })));
  m.plans.forEach(p => rows.push(row({ kind: 'plan', key: 'plan-' + p.id, text: String(p.objective || '').slice(0, 160), wave: p.wave || 1, done: !!p.has_summary, gap: !!p.gap_closure })));
  m.decided.slice(-10).forEach((d, i) => rows.push(row({ kind: 'decided', key: 'decided-' + (i + 1), text: (d.from + ': ' + d.text).slice(0, 240) })));
  return rows;
}

// ---------- remote freshness (Stop hook) ----------
// A shell hook cannot upload to the Artifact, so on Stop it asks the session to publish once when the lane state changed.
const PUBLISH_EVERY_MS = 10 * 60 * 1000;
function fingerprint(m, cwd) { return crypto.createHash('sha1').update(JSON.stringify(laneRows(m, cwd).map(r => ({ ...r, updated: null })))).digest('hex'); }
function markerFile(cwd) {
  const r = spawnSync('git', ['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-dir'], { encoding: 'utf8' });
  const dir = (r.stdout || '').trim();
  return dir ? path.join(dir, 'nf-remote-dashboard.json') : null;   // per worktree, never committed
}
function readMarker(f) { try { return JSON.parse(readText(f)) || {}; } catch { return {}; } }
const PUBLISH_REASON = 'The GSD state of this lane changed since the last remote dashboard update. Run step 2 of the nf-dashboard skill now (lane JSON, upload, dataset update, then --mark-published) and stop. Do nothing else. If a step is refused, say so in one line and stop.';
function publishCheck(m, cwd, stopActive, o = {}) {
  const url = o.url !== undefined ? o.url : (readConfig(cwd).neonflower || {}).remote_dashboard;
  const f = o.file !== undefined ? o.file : markerFile(cwd);
  if (!url || !f || stopActive) return null;
  const now = o.now || Date.now(), mk = readMarker(f), fp = fingerprint(m, cwd);
  if (mk.hash === fp || now - (mk.askedAt || 0) < PUBLISH_EVERY_MS) return null;
  writeAtomic(f, JSON.stringify({ ...mk, askedAt: now }));
  return PUBLISH_REASON;
}
function markPublished(m, cwd, o = {}) {
  const f = o.file !== undefined ? o.file : markerFile(cwd);
  if (!f) return null;
  writeAtomic(f, JSON.stringify({ ...readMarker(f), hash: fingerprint(m, cwd), publishedAt: o.now || Date.now() }));
  return f;
}

// ---------- io ----------
function writeAtomic(out, html) { fs.mkdirSync(path.dirname(out), { recursive: true }); const tmp = out + '.tmp-' + process.pid; fs.writeFileSync(tmp, html); fs.renameSync(tmp, out); }
function render(cwd, phase, out) { const m = buildModel(cwd, phase); writeAtomic(out, renderHtml(m)); return m; }

function selfTest() {
  const fx = path.join(__dirname, 'fixtures', 'planning-mini');
  process.env.GSD_TOOLS = '/nonexistent/gsd-tools.cjs';
  const out = path.join(os.tmpdir(), 'nf-dashboard-selftest-' + process.pid + '.html');
  const m = buildModel(fx, null); const html = renderHtml(m); writeAtomic(out, html);
  const assert = (c, msg) => { if (!c) { console.error('SELF-TEST FAIL: ' + msg); process.exit(1); } };
  assert(m.phase === '7' || m.phase === '07', 'phase detected from files, got ' + m.phase);
  assert(m.goal.includes('demo goal'), 'goal parsed from ROADMAP');
  assert(m.criteria.length === 2, 'two success criteria');
  assert(m.plans.length === 2, 'two plans, got ' + m.plans.length);
  const needTexts = m.needs.map(n => n.text).join('\n');
  assert(m.needs.filter(n => n.level !== 'info').length === 6, 'six needs-you items, got ' + m.needs.length + ':\n' + needTexts);
  assert(/waiting for your answer/i.test(needTexts) && /checkpoint|will stop/i.test(needTexts) && /Open question/.test(needTexts), 'needs rules fire');
  assert(m.decided.length === 1, 'one decision from SUMMARY');
  assert(m.gapRoundsExecuted === 1 && m.gapRounds === 1, 'gap rounds 1/1');
  assert(['discover', 'plan', 'execute', 'verify'].every(id => html.includes('id="' + id + '"')), 'four tabs');
  assert(!html.includes('undefined'), 'no undefined in html');
  assert(html.includes('unavailable:'), 'degrades with a note when gsd-tools is missing');
  process.env.GSD_WORKSTREAM = 'demo'; const mw = buildModel(fx, null); delete process.env.GSD_WORKSTREAM;
  assert(mw.workstream === 'demo' && renderHtml(mw).includes('workstream demo'), 'workstream name in header');
  const lr = laneRows(m, fx); assert(lr[0].kind === 'lane' && lr[0].needs_count === 6 && lr.every(r => Object.keys(r).length === Object.keys(lr[0]).length), 'lane rows shape');
  const mf = path.join(os.tmpdir(), 'nf-marker-' + process.pid + '.json'), U = 'https://claude.ai/artifact/x', t0 = 1e12;
  assert(publishCheck(m, fx, false, { url: U, file: mf, now: t0 }) === PUBLISH_REASON, 'changed state asks to publish');
  assert(publishCheck(m, fx, false, { url: U, file: mf, now: t0 + 60000 }) === null, 'asks at most once per 10 min');
  assert(publishCheck(m, fx, true, { url: U, file: mf, now: t0 + PUBLISH_EVERY_MS + 1 }) === null, 'never blocks twice in one stop');
  assert(publishCheck(m, fx, false, { url: '', file: mf, now: t0 + PUBLISH_EVERY_MS + 1 }) === null, 'no remote dashboard, no ask');
  markPublished(m, fx, { file: mf, now: t0 + 1 });
  assert(publishCheck(m, fx, false, { url: U, file: mf, now: t0 + 2 * PUBLISH_EVERY_MS }) === null, 'published state, no ask');
  const m2 = { ...m, status: 'verifying-changed' };
  assert(publishCheck(m2, fx, false, { url: U, file: mf, now: t0 + 2 * PUBLISH_EVERY_MS }) === PUBLISH_REASON, 'new change asks again');
  fs.rmSync(mf, { force: true });
  console.log('self-test ok: ' + out);
}

function main() {
  const a = process.argv.slice(2); const get = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  if (a.includes('--self-test')) return selfTest();
  const cwd = path.resolve(get('--cwd') || process.env.CLAUDE_PROJECT_DIR || process.cwd());
  const out = get('--out') || path.join(cwd, '.claude', 'visuals', 'gsd-dashboard.html');
  if (a.includes('--hook')) {
    let input = ''; try { input = fs.readFileSync(0, 'utf8'); } catch { }
    let j = {}; try { j = JSON.parse(input) || {}; } catch { }
    const fp = (j.tool_input || {}).file_path;
    if (fp && !fp.includes('/.planning/')) return;           // a write elsewhere: nothing to do
    if (!exists(path.join(cwd, '.planning'))) return;        // not a GSD project
    if (j.hook_event_name === 'Stop') {                      // render, then ask once to publish if the lane changed
      const m = render(cwd, null, out);
      const reason = publishCheck(m, cwd, !!j.stop_hook_active);
      if (reason) console.log(JSON.stringify({ decision: 'block', reason }));
      return;
    }
    try { if (Date.now() - fs.statSync(out).mtimeMs < DEBOUNCE_MS) return; } catch { }
  }
  if (!exists(path.join(cwd, '.planning'))) { console.error('no .planning in ' + cwd); process.exit(a.includes('--hook') ? 0 : 2); }
  const m = render(cwd, get('--phase'), out);
  if (a.includes('--mark-published')) { const f = markPublished(m, cwd); console.log(f ? 'marked: ' + f : 'not a git worktree, nothing marked'); return; }
  const laneOut = get('--lane-json');
  if (laneOut) { const id = laneId(cwd, m.workstream); const f = laneOut === '-' ? null : path.join(laneOut, id + '.json'); const body = JSON.stringify(laneRows(m, cwd));
    if (f) { writeAtomic(f, body); console.log(JSON.stringify({ lane: id, file: f, rows: JSON.parse(body).length, bytes: body.length })); } else console.log(body); return; }
  if (a.includes('--json')) console.log(JSON.stringify(m, null, 1)); else console.log(path.relative(cwd, out));
}
if (require.main === module) main();
module.exports = { frontmatter, buildModel, renderHtml, laneRows, laneId, publishCheck, markPublished };
