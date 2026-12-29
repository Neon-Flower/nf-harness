#!/usr/bin/env node
'use strict';
// WCAG 2.2 AA audit of a Design-canvas prototype kept as files (<dir>/project/*.dc.html, tokens from project/ds/*/tokens.css).
// Static: contrast of literal/token colors, names of controls, labels, alt text, target size, lang/title.
// shortcut: colors from {{holes}} or runtime state are not resolved (counted as "unchecked"); a browser axe run on the built UI covers them.
// Usage: proto-a11y.cjs <prototype dir> [--json]   exit 1 when any error, 2 when there is no screen to check
const fs = require('fs'), path = require('path');

const NAMED = { white: '#ffffff', black: '#000000', transparent: null };
function walk(d) { return fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]) : []; }
function tokens(dir) {
  const t = {};
  for (const f of walk(path.join(dir, 'project', 'ds')).filter(f => f.endsWith('.css'))) {
    const css = fs.readFileSync(f, 'utf8').replace(/@media[^{]*\{[\s\S]*?\}\s*\}/g, '').replace(/\[data-theme=["']?dark["']?\][^{]*\{[^}]*\}/g, '');
    for (const m of css.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)) if (!(m[1] in t)) t[m[1]] = m[2].trim();
  }
  return t;
}
function resolve(v, tk, depth = 0) {
  if (v == null || depth > 8) return null;
  v = v.trim().replace(/!important/, '').trim();
  const m = v.match(/^var\(\s*(--[\w-]+)\s*(?:,\s*(.+))?\)$/);
  if (m) return tk[m[1]] != null ? resolve(tk[m[1]], tk, depth + 1) : resolve(m[2], tk, depth + 1);
  return v;
}
function rgb(v) {
  if (!v) return null; v = v.toLowerCase();
  if (v in NAMED) return NAMED[v] ? rgb(NAMED[v]) : null;
  let m = v.match(/^#([0-9a-f]{3,8})$/);
  if (m) { let h = m[1]; if (h.length <= 4) h = [...h].map(c => c + c).join(''); const a = h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1; return a < 1 ? null : [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); }
  m = v.match(/^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
  if (m) { if (m[4] && parseFloat(m[4]) < (m[4].endsWith('%') ? 100 : 1)) return null; return [m[1], m[2], m[3]].map(Number); }
  return null; // hsl, gradients, holes: unchecked
}
const lum = c => { const [r, g, b] = c.map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const style = (attrs, prop) => { const s = (attrs.match(/\bstyle\s*=\s*"([^"]*)"/) || [])[1] || ''; const m = s.match(new RegExp('(?:^|;)\\s*' + prop + '\\s*:\\s*([^;]+)')); return m ? m[1].trim() : null; };
const attr = (attrs, n) => { const m = attrs.match(new RegExp('\\b' + n + '\\s*=\\s*"([^"]*)"')); return m ? m[1] : (new RegExp('\\b' + n + '(\\s|$|/)').test(attrs) ? '' : null); };
const px = v => { const m = (v || '').match(/^([\d.]+)(px|rem)?$/); return m ? parseFloat(m[1]) * (m[2] === 'rem' ? 16 : 1) : null; };
const VOID = new Set(['img', 'input', 'br', 'hr', 'meta', 'link', 'source', 'area', 'col', 'embed', 'wbr']);
const CONTROL = new Set(['button', 'a', 'input', 'select', 'textarea']);

function auditFile(file, tk) {
  const src = fs.readFileSync(file, 'utf8'), name = path.basename(file), out = [];
  const add = (level, rule, msg) => out.push({ file: name, level, rule, msg });
  if (!/<html[^>]*\blang="[^"]+"/.test(src)) add('error', '3.1.1', 'html element has no lang');
  if (!/<title>\s*[^<\s][^<]*<\/title>/.test(src)) add('error', '2.4.2', 'page has no <title>');
  const body = (src.match(/<x-dc>([\s\S]*)<\/x-dc>/) || [, src])[1].replace(/<helmet>[\s\S]*?<\/helmet>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const labelled = new Set([...body.matchAll(/<label\b[^>]*\bfor="([^"]+)"/g)].map(m => m[1]));
  const stack = [{ tag: 'root', fg: rgb(resolve('#000000', tk)), bg: [255, 255, 255], size: 16, bold: false }];
  let unchecked = 0, checked = 0;
  const re = /<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g; let m;
  const open = [];
  while ((m = re.exec(body))) {
    if (m[5] != null) {
      const text = m[5].replace(/\{\{[^}]*\}\}/g, 'x').trim(); if (!text) continue;
      const top = stack[stack.length - 1]; open.forEach(o => { o.text = true; });
      if (!top.fg || !top.bg) { unchecked++; continue; }
      checked++; const large = top.size >= 24 || (top.size >= 18.66 && top.bold); const need = large ? 3 : 4.5; const r = ratio(top.fg, top.bg);
      if (r < need) add('error', '1.4.3', `contrast ${r.toFixed(2)}:1 < ${need}:1 for "${text.slice(0, 40)}"`);
      continue;
    }
    const [, close, tagRaw, attrs, self] = m; const tag = tagRaw.toLowerCase();
    if (close) { const i = stack.map(s => s.tag).lastIndexOf(tag); if (i > 0) stack.length = i; const j = open.map(o => o.tag).lastIndexOf(tag); if (j >= 0) { const o = open.splice(j)[0]; if (!o.text && !o.name) add('error', '4.1.2', `<${tag}> has no text or aria-label`); } continue; }
    const top = stack[stack.length - 1];
    const fgRaw = resolve(style(attrs, 'color'), tk), bgRaw = resolve(style(attrs, 'background-color') || style(attrs, 'background'), tk);
    const fg = fgRaw == null ? top.fg : rgb(fgRaw), bg = bgRaw == null ? top.bg : rgb(bgRaw);
    const size = px(resolve(style(attrs, 'font-size'), tk)) || top.size; const w = style(attrs, 'font-weight'); const bold = w ? (w === 'bold' || parseInt(w, 10) >= 700) : top.bold;
    if (/\bonClick\s*=/.test(attrs) && (tag === 'div' || tag === 'span')) add('error', '2.1.1', `<${tag}> with onClick is not keyboard-reachable; use <button> or <a href>`);
    if (tag === 'img' && attr(attrs, 'alt') == null) add('error', '1.1.1', 'img has no alt (use alt="" for decoration)');
    if ((tag === 'input' && !/type="(hidden|submit|button)"/.test(attrs)) || tag === 'select' || tag === 'textarea') {
      const id = attr(attrs, 'id'); const inLabel = open.some(o => o.tag === 'label') || stack.some(s => s.tag === 'label');
      if (!(id && labelled.has(id)) && attr(attrs, 'aria-label') == null && attr(attrs, 'aria-labelledby') == null && !inLabel) add('error', '1.3.1', `<${tag}${id ? ' id=' + id : ''}> has no label`);
    }
    if (CONTROL.has(tag) && tag !== 'input' || /\bonClick\s*=/.test(attrs)) {
      const h = px(resolve(style(attrs, 'height') || style(attrs, 'min-height'), tk)), wd = px(resolve(style(attrs, 'width') || style(attrs, 'min-width'), tk));
      const small = Math.min(h ?? 99, wd ?? 99);
      if (small < 24) add('error', '2.5.8', `<${tag}> target ${small}px < 24px`); else if (small < 44) add('warning', 'house', `<${tag}> target ${small}px < 44px house minimum`);
    }
    const node = { tag, fg, bg, size, bold };
    if (!self && !VOID.has(tag)) { stack.push(node); if (tag === 'button' || (tag === 'a' && attr(attrs, 'href') != null)) open.push({ tag, text: false, name: attr(attrs, 'aria-label') != null || attr(attrs, 'aria-labelledby') != null || attr(attrs, 'title') != null }); }
    if (tag === 'img' && open.length && attr(attrs, 'alt')) open[open.length - 1].text = true;
  }
  return { findings: out, checked, unchecked };
}

function audit(dir) {
  const tk = tokens(dir), files = walk(path.join(dir, 'project')).filter(f => f.endsWith('.dc.html') && !f.includes(path.sep + 'ds' + path.sep));
  const res = files.map(f => auditFile(f, tk));
  return { files: files.length, findings: res.flatMap(r => r.findings), checked: res.reduce((s, r) => s + r.checked, 0), unchecked: res.reduce((s, r) => s + r.unchecked, 0) };
}

function selfTest() {
  const os = require('os'); const d = fs.mkdtempSync(path.join(os.tmpdir(), 'proto-a11y-'));
  fs.mkdirSync(path.join(d, 'project', 'ds', 'x'), { recursive: true });
  fs.writeFileSync(path.join(d, 'project', 'ds', 'x', 'tokens.css'), ':root{--fg:#767676;--bg:#ffffff;--weak:#aaaaaa}\n@media (prefers-color-scheme: dark){:root{--fg:#ffffff}}');
  fs.writeFileSync(path.join(d, 'project', 'Main.dc.html'), `<!doctype html><html lang="en"><head><title>T</title></head><body><x-dc><helmet><style>p{color:#eee}</style></helmet>
<div style="background: var(--bg); color: var(--fg)"><p>ok grey 4.54</p><p style="color: var(--weak)">too light</p>
<h1 style="font-size: 24px; color: #949494">large ok 3.03</h1>
<button style="height: 20px">Tiny</button><button aria-label="Close" style="height: 32px"><svg aria-hidden="true"></svg></button><button><svg></svg></button>
<a href="Next.dc.html" style="min-height: 48px">Next</a><div onClick="{{ go }}">Go</div>
<img src="/_blob/1"><label for="e">Email</label><input id="e"><input id="n"><label>Name <input id="m"></label>
<p style="color: {{accent}}">hole</p></div></x-dc></body></html>`);
  const r = audit(d); const k = r.findings.map(f => f.rule + ':' + f.level).sort();
  const want = ['1.1.1:error', '1.3.1:error', '1.4.3:error', '2.1.1:error', '2.5.8:error', '4.1.2:error', 'house:warning'].sort();
  fs.rmSync(d, { recursive: true, force: true });
  if (JSON.stringify(k) !== JSON.stringify(want)) { console.error('SELF-TEST FAIL\n got  ' + k.join(' ') + '\n want ' + want.join(' ') + '\n' + JSON.stringify(r.findings, null, 1)); process.exit(1); }
  if (r.unchecked !== 1) { console.error('SELF-TEST FAIL: expected 1 unchecked text (the {{accent}} hole), got ' + r.unchecked); process.exit(1); }
  const none = require('child_process').spawnSync(process.execPath, [__filename, path.join(d, 'gone')], { encoding: 'utf8' });
  if (none.status !== 2 || !/no screens/.test(none.stderr)) { console.error('SELF-TEST FAIL: a folder without screens must be exit 2, got ' + none.status); process.exit(1); }
  console.log('proto-a11y self-test ok');
}

if (require.main === module) {
  const a = process.argv.slice(2);
  if (a.includes('--self-test')) return selfTest();
  const dir = a.find(x => !x.startsWith('--')); if (!dir) { console.error('usage: proto-a11y.cjs <prototype dir> [--json]'); process.exit(2); }
  const r = audit(path.resolve(dir));
  if (!r.files) { console.error(`proto-a11y: no screens (project/*.dc.html) in ${path.resolve(dir)}, nothing was checked`); process.exit(2); }
  if (a.includes('--json')) console.log(JSON.stringify(r, null, 1));
  else {
    const e = r.findings.filter(f => f.level === 'error'), w = r.findings.filter(f => f.level === 'warning');
    console.log(`proto-a11y: ${r.files} screens, ${e.length} errors, ${w.length} warnings, contrast checked on ${r.checked} texts, ${r.unchecked} unchecked (runtime colors)`);
    for (const f of r.findings) console.log(`- [${f.level}] ${f.file} WCAG ${f.rule}: ${f.msg}`);
  }
  process.exit(r.findings.some(f => f.level === 'error') ? 1 : 0);
}
module.exports = { audit, ratio, rgb };
