#!/usr/bin/env node
// Review gate: no push and no PR without a code review AND a security review of the exact commit.
// Records live inside .git like the ship gate's marker: <git common dir>/nf-reviews/<sha>.json (the tree stays clean).
// Only repos with .planning/config.json are gated; neonflower.review_gate: false turns it off for a repo.
// In a gated repo the hook fails closed: a command that looks like a push or PR but whose target it cannot tell is refused.
//   review-gate.cjs                     PreToolUse hook on Bash (JSON on stdin): denies git push, gh pr create, gh pr ready
//   review-gate.cjs record --code-rounds N --security-rounds N --fixed N [--owner-accepted <card link>]
//   review-gate.cjs docs-only [--base <ref>]   only docs .md and .planning/ files changed: records "docs-only, no review"
//   review-gate.cjs check [<rev>]       exit 0 when <rev> (default HEAD) may be pushed
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const run = (cmd, args, cwd, gd) => {
  try {
    return execFileSync(cmd, args, { cwd, env: gd ? { ...process.env, GIT_DIR: gd } : process.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 8000 }).trim();
  } catch { return null; }
};
// c = { dir, gd }: the folder, and the git dir when the command names one (--git-dir, GIT_DIR)
const git = (c, ...a) => run('git', a, c.dir, c.gd);
const exists = (c, ref) => git(c, 'show-ref', '--verify', '--quiet', ref) !== null;

function gated(c) {
  const top = c.gd ? (path.basename(c.gd) === '.git' ? path.dirname(c.gd) : null) : git(c, 'rev-parse', '--show-toplevel');
  if (!top) return Boolean(c.gd); // an unusual git dir: fail closed
  const cfg = path.join(top, '.planning', 'config.json');
  if (!fs.existsSync(cfg)) return false;
  try {
    const j = JSON.parse(fs.readFileSync(cfg, 'utf8'));
    return !(j.neonflower && j.neonflower.review_gate === false) && j['neonflower.review_gate'] !== false;
  } catch { return true; }
}

function base(c, override) {
  if (override) return override;
  const head = git(c, 'rev-parse', '--abbrev-ref', 'origin/HEAD');
  for (const r of [head, 'origin/main', 'origin/master']) if (r && r !== 'origin/HEAD' && git(c, 'rev-parse', '--verify', '--quiet', r)) return r;
  return null;
}

// Files the commit changes against the base (a rename lists both paths); null when there is no base.
function changed(c, sha, b) {
  const out = b && git(c, 'diff', '--no-renames', '--name-only', `${b}...${sha}`);
  return out == null ? null : out.split('\n').filter(Boolean);
}
// Prompt files are code for the agents that load them: they need both reviews.
const PROMPT = /(^|\/)(SKILL|CLAUDE|AGENTS)\.md$|(^|\/)(agents|commands|skills|hooks)\/.*\.md$/;
const docsFile = (f) => f !== '.planning/config.json' && !PROMPT.test(f) && (f.endsWith('.md') || f.startsWith('.planning/'));
const recordPath = (c, sha) => path.join(git(c, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'nf-reviews', `${sha}.json`);

function passes(c, sha) {
  try {
    const r = JSON.parse(fs.readFileSync(recordPath(c, sha), 'utf8'));
    if (r.sha === sha && ((r.code_review === 'pass' && r.security_review === 'pass') || r.docs_only === true)) return true;
  } catch { /* no record */ }
  const files = changed(c, sha, base(c));
  return files != null && files.length === 0; // nothing changed against the base: nothing to review
}

function hint(sha) {
  return `Review gate: commit ${sha.slice(0, 9)} has no passing code review + security review record. Run the Skill gsd-nf-review `
    + '(both reviews, every finding fixed, max 3 rounds; it records the commit). A change of only docs .md and .planning/ files: '
    + `node ${__filename} docs-only. Then run this command again.`;
}
const PLAIN = (why) => `Review gate: ${why}. Say the push plainly in its own command: git push origin <branch> (or gh pr create / gh pr ready from the branch's folder).`;

// --- command parsing ---
const PUSHY = /\bgit\b[\s\S]*\bpush\b|\bgh\b[\s\S]*\bpr\s+(create|ready)\b/;
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
const DATA = new Set(['cat', 'tee', 'git', 'gh', 'head', 'tail', 'sed', 'awk', 'grep', 'wc', 'jq', 'read', 'mapfile', 'sort', 'uniq', 'diff', 'base64', 'printf', 'echo']);
// Heredocs: a body fed to a shell is commands (kept); a body fed to cat, tee, git commit -F and similar is data (cut);
// a body fed to anything else (python, node, ssh, xargs) is a wrapper when it mentions a push.
function heredocs(s) {
  const out = []; const ends = []; let wrapper = false;
  for (const line of s.split('\n')) {
    if (ends.length) {
      const e = ends[0];
      if (line.replace(/^\t+/, '').trim() === e.word) { ends.shift(); continue; }
      if (e.mode === 'keep') out.push(line); else if (e.mode === 'runner' && PUSHY.test(line)) wrapper = true;
      continue;
    }
    out.push(line);
    // quoted strings and $(( )) are not heredoc markers; the quoted word right after << is
    const vis = line.replace(/\$\(\([^]*?\)\)/g, '').replace(/(?<!<<-?\s*)("(?:[^"\\]|\\.)*"|'[^']*')/g, '""');
    for (const m of vis.matchAll(/<<(?!<)-?\s*(['"]?)([\w.-]+)\1/g)) {
      const t = tokens(vis.slice(0, m.index).split(/&&|\|\||[;&|(]/).pop()); const w = word(t, cmdStart(t, {}));
      ends.push({ word: m[2], mode: SHELLS.has(w) ? 'keep' : DATA.has(w) ? 'cut' : 'runner' });
    }
  }
  return { text: out.join('\n'), wrapper };
}
// Quoted prose (commit messages, PR bodies) becomes ""; short quoted words stay.
const unquote = (s) => s.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, (q) => (/\s/.test(q) ? '""' : q.slice(1, -1)));
const home = (p) => p.replace(/^~(?=\/|$)/, os.homedir());
const tokens = (seg) => seg.replace(/^[\s({!]+/, '').replace(/[\s)}]+$/, '').split(/\s+/).filter(Boolean);
const word = (t, i) => path.basename(t[i] || '');

// Index of the command word after VAR=val, env, sudo, time and similar prefixes; VAR=val go into env.
const PREFIX = new Set(['sudo', 'env', 'time', 'nohup', 'command', 'exec', 'nice', 'builtin', 'timeout']);
function cmdStart(t, env) {
  let i = 0;
  while (i < t.length) {
    if (/^[A-Za-z_]\w*=/.test(t[i])) { const k = t[i].indexOf('='); env[t[i].slice(0, k)] = t[i].slice(k + 1); i++; continue; }
    if (!PREFIX.has(word(t, i))) break;
    const timeout = word(t, i) === 'timeout'; i++;
    while (i < t.length && (t[i].startsWith('-') || t[i].startsWith('$'))) i += /^-[ugpnCk]$/.test(t[i]) ? 2 : 1;
    if (timeout) i++;
  }
  return i;
}

// git global options up to the subcommand; tracks -C and --git-dir; any alias set on the command line is refused.
function gitSub(t, i, c) {
  let j = i + 1; c = { ...c };
  while (j < t.length && t[j].startsWith('-')) {
    const o = t[j];
    if (/alias\./i.test(o) || ((o === '-c' || o === '--config-env') && /alias\./i.test(t[j + 1] || ''))) return { c, deny: PLAIN('git -c alias.* is not allowed with the review gate') };
    if (o === '-C') { c.dir = path.resolve(c.dir, home(t[j + 1] || '.')); j += 2; } else if (o === '--git-dir') { c.gd = path.resolve(c.dir, home(t[j + 1] || '')); j += 2; } else if (o.startsWith('--git-dir=')) { c.gd = path.resolve(c.dir, home(o.slice(10))); j++; } else if (['-c', '--config-env', '--work-tree', '--namespace'].includes(o)) j += 2;
    else j++;
  }
  return { c, sub: t[j], args: t.slice(j + 1) };
}

const VALUE_OPTS = /^(-o|--push-option|--repo|--receive-pack|--exec)$/;
// Revisions a git push would send; deny when it cannot tell.
function pushTargets(c, a) {
  const has = (...k) => a.some((x) => k.includes(x));
  if (has('--delete', '-d')) return [];
  const pos = [];
  for (let k = 0; k < a.length; k++) { if (VALUE_OPTS.test(a[k])) k++; else if (!a[k].startsWith('-')) pos.push(a[k]); }
  const out = [];
  const all = has('--all', '--branches', '--mirror');
  if (all) for (const r of (git(c, 'for-each-ref', '--format=%(refname)', 'refs/heads') || '').split('\n').filter(Boolean)) out.push({ c, rev: r });
  const refs = pos.slice(1);
  for (let k = 0; k < refs.length; k++) {
    if (refs[k] === 'tag') { k++; continue; }
    const [src, dst = ''] = refs[k].replace(/^\+/, '').split(':');
    if (!src) continue; // :dst deletes
    const tag = src.startsWith('refs/tags/') || (!exists(c, `refs/heads/${src}`) && exists(c, `refs/tags/${src}`));
    if (tag && (!dst || dst.startsWith('refs/tags/'))) continue; // a tag pushed onto a branch is checked
    out.push({ c, rev: src });
  }
  if (!refs.length && !all && !has('--tags')) {
    if (git(c, 'config', '--get', 'push.default') === 'matching') return [{ c, deny: PLAIN('push.default=matching pushes every matching branch') }];
    if (git(c, 'config', '--get-regexp', '^remote\\..*\\.push$')) return [{ c, deny: PLAIN('a remote.*.push refspec decides what a bare push sends') }];
    out.push({ c, rev: 'HEAD' });
  }
  return out;
}

function ghTarget(c, t, i) {
  const a = t.slice(i + 3);
  const val = (...k) => { for (let j = 0; j < a.length; j++) { if (k.includes(a[j])) return a[j + 1] || ''; for (const x of k) if (a[j].startsWith(`${x}=`)) return a[j].slice(x.length + 1); } return undefined; };
  if (t[i + 2] === 'create') {
    const h = val('--head', '-H');
    if (h === undefined) return [{ c, rev: 'HEAD' }];
    if (h.includes(':') || !git(c, 'rev-parse', '--verify', '--quiet', `${h}^{commit}`)) return [{ c, deny: PLAIN(`cannot tell which local commit --head ${h} is`) }];
    return [{ c, rev: h }];
  }
  if (a.includes('--undo')) return [];
  const repo = val('--repo', '-R');
  const pr = a.find((x, j) => !x.startsWith('-') && !/^(-R|--repo)$/.test(a[j - 1] || ''));
  if (!pr) return [{ c, rev: 'HEAD' }];
  const sha = run('gh', ['pr', 'view', pr, ...(repo ? ['--repo', repo] : []), '--json', 'headRefOid', '-q', '.headRefOid'], c.dir);
  if (!sha || !/^[0-9a-f]{40}$/.test(sha)) return [{ c, deny: PLAIN(`cannot read the head commit of PR ${pr} (gh pr view failed)`) }];
  const local = () => git(c, 'cat-file', '-e', `${sha}^{commit}`) !== null;
  if (!local()) git(c, 'fetch', '--quiet', 'origin', sha);
  if (!local()) return [{ c, deny: PLAIN(`the head commit ${sha.slice(0, 9)} of PR ${pr} is not in this clone`) }];
  return [{ c, rev: sha }];
}

const GIT_BUILTIN = new Set(['status', 'log', 'diff', 'add', 'commit', 'fetch', 'pull', 'show', 'branch', 'switch', 'checkout', 'rev-parse', 'merge',
  'rebase', 'stash', 'tag', 'config', 'remote', 'worktree', 'reset', 'restore', 'mv', 'rm', 'ls-files', 'cherry-pick', 'grep', 'blame', 'init',
  'clone', 'describe', 'for-each-ref', 'show-ref', 'cat-file', 'notes', 'rev-list', 'merge-base', 'reflog', 'symbolic-ref', 'ls-remote', 'clean', 'apply']);

// The pushes and PR commands the parser understands: items { c, rev } or { c, deny }, and how many such commands it saw.
// Follows a git alias chain (at most 5 steps): true when it ends in push, or runs a shell command that calls git or gh.
function aliasPushes(c, sub, depth) {
  for (let n = 0; n < 5; n++) {
    if (!sub || sub === 'push' || GIT_BUILTIN.has(sub)) return sub === 'push';
    const a = git(c, 'config', '--get', `alias.${sub}`);
    if (!a) return false;
    if (a.startsWith('!')) { const r = analyze(a.slice(1), c.dir, depth + 1); return r.items.length > 0 || r.wrapper || r.direct > 0 || r.varDir; }
    const g = gitSub(['git', ...a.split(/\s+/)], 0, c);
    if (g.deny) return true;
    sub = g.sub;
  }
  return true;
}

// Quoted strings run as commands: bash|sh|zsh -c '<str>' and eval '<str>'. They are parsed again, not treated as prose.
const INNER = /(\b(?:bash|sh|zsh|dash|ksh)\s+(?:-[a-zA-Z]+\s+)*-[a-zA-Z]*c\s+|\beval\s+)("(?:[^"\\]|\\.)*"|'[^']*')/g;
const unq = (q) => (q[0] === '"' ? q.slice(1, -1).replace(/\\(["\\$`])/g, '$1') : q.slice(1, -1));

// Everything a command would push or open: items { c, rev } or { c, deny }, how many push/PR commands the parser read,
// how many the raw text holds, whether a wrapper hides one, and every folder it visits.
function analyze(text, cwd, depth = 0) {
  const res = { items: [], cmds: 0, direct: 0, wrapper: false, varDir: false, dirs: [cwd] };
  if (depth > 3) { res.wrapper = PUSHY.test(text); return res; }
  const h = heredocs(text);
  res.wrapper = h.wrapper;
  const inner = []; const used = new Set();
  const scan = new RegExp(`${INNER.source}|"(?:[^"\\\\]|\\\\.)*"|'[^']*'`, 'g'); // a quoted string is consumed whole, so a -c inside prose stays prose
  const pre = h.text.replace(scan, (m, p, q) => (p === undefined ? m : (inner.push(unq(q)), `${p}__INNER${inner.length - 1}__`)));
  // other quoted text is prose, unless it mentions a push and goes to a command that may run it (ssh, python -c, xargs)
  for (const m of pre.matchAll(/"(?:[^"\\]|\\.)*"|'[^']*'/g)) {
    if (!PUSHY.test(m[0])) continue;
    const t = tokens(unquote(pre.slice(0, m.index)).split(/&&|\|\||[;&|\n(]/).pop());
    if (!HARMLESS.has(word(t, cmdStart(t, {})))) res.wrapper = true;
  }
  let s = unquote(pre);

  // raw pass: split at every separator and substitution; a push here that the parser misses is hidden
  for (const seg of s.split(/\$\(|`|&&|\|\||[;&|\n(){}]/)) {
    if (!PUSHY.test(seg)) continue;
    const t = tokens(seg); const i = cmdStart(t, {}); const w = word(t, i);
    if (w === 'git' && gitSub(t, i, { dir: '/' }).sub === 'push') res.direct++;
    else if (w === 'gh' && t[i + 1] === 'pr' && /^(create|ready)$/.test(t[i + 2] || '')) res.direct++;
    else if (!HARMLESS.has(w)) res.wrapper = true;
  }

  while (/\$\([^()]*\)/.test(s)) s = s.replace(/\$\([^()]*\)/g, '$SUB');
  s = s.replace(/`[^`]*`/g, '$SUB').replace(/\d*>&\d+|&>>?\s*\S+|\d*>>?\s*\S+|(?<!<)<(?!<)\s*\S+/g, ' '); // redirections are not arguments
  let dir = cwd; let gd;
  for (const seg of s.split(/&&|\|\||[;&|\n]/)) {
    const t = tokens(seg); const env = {}; const i = cmdStart(t, env); const w = word(t, i);
    if ((w === 'cd' || w === 'pushd') && t[i + 1] && t[i + 1] !== '-') { if (t[i + 1].includes('$')) res.varDir = true; dir = path.resolve(dir, home(t[i + 1])); res.dirs.push(dir); continue; }
    if (w === 'export') { for (const x of t.slice(i + 1)) if (x.startsWith('GIT_DIR=')) { if (x.includes('$')) res.varDir = true; gd = path.resolve(dir, home(x.slice(8))); } continue; }
    if ((env.GIT_DIR || '').includes('$')) res.varDir = true;
    const c = { dir, gd: env.GIT_DIR ? path.resolve(dir, home(env.GIT_DIR)) : gd };
    const ph = t.slice(i + 1).map((x) => /^__INNER(\d+)__$/.exec(x)).find(Boolean);
    if ((SHELLS.has(w) || w === 'eval') && ph) {
      used.add(Number(ph[1]));
      const r = analyze(inner[Number(ph[1])], dir, depth + 1);
      res.items.push(...r.items); res.cmds += r.cmds; res.direct += r.direct; res.wrapper = res.wrapper || r.wrapper; res.varDir = res.varDir || r.varDir; res.dirs.push(...r.dirs);
    } else if (w === 'git') {
      const g = gitSub(t, i, c);
      if (t.some((x, k) => k > i && x.includes('$') && (/^(-C|--git-dir)$/.test(t[k - 1]) || x.startsWith('--git-dir=')))) res.varDir = true;
      if (g.deny) { res.cmds++; res.items.push({ c: g.c, deny: g.deny }); continue; }
      if (g.sub === 'push') { res.cmds++; res.items.push(...pushTargets(g.c, g.args)); continue; }
      if (aliasPushes(g.c, g.sub, depth)) { res.cmds++; res.items.push({ c: g.c, deny: PLAIN(`git ${g.sub} is an alias that pushes`) }); }
    } else if (w === 'gh' && t[i + 1] === 'pr' && /^(create|ready)$/.test(t[i + 2] || '')) {
      res.cmds++; res.items.push(...ghTarget(c, t, i));
    }
  }
  // a -c or eval string the parser did not reach (inside $( ), a pipe into a shell) is hidden when it mentions a push
  inner.forEach((x, k) => { if (!used.has(k) && PUSHY.test(x)) res.wrapper = true; });
  return res;
}

const HARMLESS = new Set(['echo', 'printf', 'grep', 'egrep', 'fgrep', 'rg', 'cat', 'sed', 'awk', 'head', 'tail', 'less', 'wc', 'jq', 'true', 'test', '[', 'git', 'gh']);

function verdict(input) {
  const raw = String(((input && input.tool_input) || {}).command || '');
  if (!/\b(git|gh)\b/.test(raw)) return null;
  const cwd = (input && input.cwd) || process.cwd();
  if (!fs.existsSync(cwd)) return null;
  const r = analyze(raw, cwd);
  if (r.varDir && (r.cmds > 0 || r.direct > 0 || r.wrapper)) return PLAIN('the folder is in a variable, so the gate cannot tell which repo this pushes');
  if ((r.wrapper || r.direct > r.cmds) && (r.dirs.some((d) => fs.existsSync(d) && gated({ dir: d })) || r.items.some((x) => gated(x.c)))) {
    return PLAIN('this command pushes or opens a PR in a way the gate cannot read (a wrapper, a subshell or a substitution)');
  }
  for (const it of r.items) {
    if (!gated(it.c)) continue;
    if (it.deny) return it.deny;
    const sha = git(it.c, 'rev-parse', '--verify', '--quiet', `${it.rev}^{commit}`);
    if (!sha) return PLAIN(`cannot tell which commit '${it.rev}' is`);
    if (!passes(it.c, sha)) return hint(sha);
  }
  return null;
}

function write(c, sha, rec) {
  const p = recordPath(c, sha);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify({ sha, ...rec, date: new Date().toISOString() }, null, 2) + '\n');
  console.log(`review gate: recorded ${sha.slice(0, 9)} (${rec.note})`);
}

function cli(argv) {
  const c = { dir: process.cwd() };
  const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
  const sha = git(c, 'rev-parse', 'HEAD');
  if (!sha) { console.error('review gate: not a git repo'); return 2; }
  if (argv[0] === 'check') { const s = git(c, 'rev-parse', '--verify', '--quiet', `${argv[1] || 'HEAD'}^{commit}`); return s && passes(c, s) ? 0 : 1; }
  if (argv[0] !== 'record' && argv[0] !== 'docs-only') { console.error('usage: review-gate.cjs record|docs-only|check (see the header)'); return 2; }
  if (git(c, 'status', '--porcelain', '--untracked-files=no')) { console.error('review gate: uncommitted changes. Commit the review fixes first; a record covers one commit.'); return 1; }
  if (argv[0] === 'docs-only') {
    const files = changed(c, sha, base(c, opt('--base')));
    if (files == null) { console.error('review gate: no base branch found (origin/HEAD, origin/main, origin/master). Pass --base <ref>.'); return 1; }
    const bad = files.filter((f) => !docsFile(f));
    if (bad.length) { console.error(`review gate: not docs-only, these need both reviews: ${bad.join(', ')}`); return 1; }
    write(c, sha, { docs_only: true, note: 'docs-only, no review', files });
    return 0;
  }
  const n = (k, min) => { const v = Number(opt(k)); return Number.isInteger(v) && v >= min ? v : NaN; };
  const rec = { code_review: 'pass', security_review: 'pass', code_rounds: n('--code-rounds', 1), security_rounds: n('--security-rounds', 1), findings_fixed: n('--fixed', 0) };
  if ([rec.code_rounds, rec.security_rounds, rec.findings_fixed].some(Number.isNaN)) { console.error('review gate: need --code-rounds N --security-rounds N (1+) and --fixed N (0+)'); return 2; }
  if ((rec.code_rounds > 3 || rec.security_rounds > 3) && !opt('--owner-accepted')) { console.error('review gate: more than 3 rounds needs the owner decision card link (--owner-accepted <link>)'); return 1; }
  if (opt('--owner-accepted')) rec.owner_accepted = opt('--owner-accepted');
  write(c, sha, { ...rec, note: 'code review + security review passed' });
  return 0;
}

if (require.main === module) {
  if (process.argv.length > 2) process.exit(cli(process.argv.slice(2)));
  let buf = '';
  process.stdin.on('data', (d) => { buf += d; });
  process.stdin.on('end', () => {
    let why = null;
    try { why = verdict(JSON.parse(buf || '{}')); } catch { /* garbage stdin or a crash: let the call pass */ }
    if (why) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } }));
  });
}
module.exports = { verdict, analyze };
