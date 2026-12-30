#!/usr/bin/env node
// Review gate: no push and no PR without a code review AND a security review of the exact commit.
// Records live inside .git like the ship gate's marker: <git common dir>/nf-reviews/<sha>.json (the tree stays clean).
// Only repos with .planning/config.json are gated; neonflower.review_gate: false turns it off for a repo.
// In every repo: a push from a copy that lacks the repo's own .githooks/pre-push is refused.
// In a gated repo the hook fails closed: a command that looks like a push or PR but whose target it cannot tell is refused.
//   review-gate.cjs                     PreToolUse hook on Bash (JSON on stdin): denies git push, gh pr create|new|ready and the same through gh api
//   review-gate.cjs round code|security|security-fix --from base|<rev> --findings N
//                                       logs one review round of the diff <from>..HEAD (base = merge base with the base branch)
//   review-gate.cjs fix-diff --from <rev> [--name-only]
//                                       the diff a fix round reviews: <rev>..HEAD without base changes merged in since <rev>
//                                       (a conflict resolution stays in it)
//   review-gate.cjs record [--owner-accepted <card link>]
//                                       HEAD passes when the code rounds chain from the merge base to HEAD, the security rounds
//                                       chain from one full security review (from base) to HEAD, and the last round of each found 0
//   review-gate.cjs docs-only [--base <ref>]   only docs .md and .planning/ files changed since the last record (else the base)
//   review-gate.cjs check [<rev>]       exit 0 when <rev> (default HEAD) may be pushed
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync, spawnSync } = require('child_process');

const envFor = (gd) => (gd ? { ...process.env, GIT_DIR: gd } : process.env);
// null = the command said no, or cannot run in that folder. A timeout, a kill or a cut output throws: it is not an answer, and
// callers read null as "not a gated repo", "no alias" or "clean". gh and git fetch (network): null, their caller denies on it.
const run = (cmd, args, cwd, gd) => {
  try {
    return execFileSync(cmd, args, { cwd, env: envFor(gd), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 8000, maxBuffer: 256 << 20 }).trim();
  } catch (e) {
    const cut = e.code === 'ENOBUFS' || e.code === 'ETIMEDOUT' || e.signal; // first: a cut read can also carry an exit status
    if (!cut || cmd === 'gh' || args[0] === 'fetch') return null;
    throw new Error(`${cmd} ${args[0]} did not finish (${e.code || e.signal})`);
  }
};
// c = { dir, gd }: the folder, and the git dir when the command names one (--git-dir, GIT_DIR)
const git = (c, ...a) => run('git', a, c.dir, c.gd);
// Big output (a fix diff, a blob): no timeout, 1 GiB buffer; { status, out } with out a Buffer, or null when git did not run.
function gitBig(c, args, ok = [0]) {
  try { return { status: 0, out: execFileSync('git', args, { cwd: c.dir, env: envFor(c.gd), stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 30 }) }; } catch (e) { return ok.includes(e.status) && e.stdout ? { status: e.status, out: e.stdout } : null; }
}
const exists = (c, ref) => git(c, 'show-ref', '--verify', '--quiet', ref) !== null;

const gdTop = (gd) => (gd && path.basename(gd) === '.git' ? path.dirname(gd) : null);
// inside the .git folder there is no toplevel: take the work tree of the common git dir
const topOf = (c) => (c.gd ? gdTop(c.gd) : git(c, 'rev-parse', '--show-toplevel') || gdTop(git(c, 'rev-parse', '--path-format=absolute', '--git-common-dir')));
// Read from the disk, because git refuses to answer in some repos (safe.directory, safe.bareRepository): { top } = the folder
// that holds .git, { bare } = inside a bare repo or another git dir, null = no repo.
function repoAbove(dir) {
  if (!fs.existsSync(dir)) return null;
  for (let d = fs.realpathSync(dir); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return { top: d };
    if (['objects', 'refs'].every((x) => fs.existsSync(path.join(d, x)))) return { bare: true };
    if (d === path.dirname(d)) return null;
  }
}
// The .git at top belongs to a repo without a checkout there (a .bare worktree layout), or nobody can tell.
function noCheckout(c, top) {
  const b = git(c, 'rev-parse', '--is-bare-repository');
  if (b !== null) return b === 'true';
  return run('git', ['config', '--file', path.join(top, '.git', 'config'), '--type=bool', 'core.bare'], '/') !== 'false'
    || !fs.existsSync(path.join(top, '.git', 'index')); // no index: nothing was checked out
}
// The config.json in a commit, for a folder that does not hold it on disk; undefined = that commit has none.
function commitConfig(c, rev) {
  const id = git(c, 'rev-parse', '--verify', '--quiet', `${rev}:.planning/config.json`);
  return id ? JSON.parse(git(c, 'cat-file', 'blob', id)) : undefined;
}
const gateOn = (j) => !(j.neonflower && j.neonflower.review_gate === false) && j['neonflower.review_gate'] !== false;
// rev: the commit a push sends, when the command names one
function gated(c, rev = 'HEAD') {
  let top = topOf(c);
  if (!top && (c.gd || git(c, 'rev-parse', '--is-inside-git-dir') === 'true')) return true; // an unusual git dir: fail closed
  if (!top) {
    const r = repoAbove(c.dir);
    if (!r || r.bare) return Boolean(r);
    top = r.top;
  }
  const cfg = path.join(top, '.planning', 'config.json');
  try {
    return gateOn(JSON.parse(fs.readFileSync(cfg, 'utf8')));
  } catch (e) { if ((e.code !== 'ENOENT' && e.code !== 'ENOTDIR') || noCheckout(c, top)) return true; }
  // not on disk: not gated only when the commits have none either (a clone or worktree without a checkout)
  try { return [...new Set(['HEAD', rev])].some((r) => { const j = commitConfig(c, r); return j !== undefined && gateOn(j); }); } catch { return true; }
}

function base(c, override) {
  if (override) return override;
  const head = git(c, 'rev-parse', '--abbrev-ref', 'origin/HEAD');
  for (const r of [head, 'origin/main', 'origin/master']) if (r && r !== 'origin/HEAD' && git(c, 'rev-parse', '--verify', '--quiet', r)) return r;
  return null;
}

// Files the commit changes against the base (a rename lists both paths); null when there is no base.
function changed(c, sha, b) {
  const out = b && git(c, 'diff', '--no-renames', '--no-relative', '--ignore-submodules=none', '--name-only', `${b}...${sha}`);
  return out == null ? null : out.split('\n').filter(Boolean);
}
// Prompt files are code for the agents that load them: they need both reviews. Docs = any other .md file.
const PROMPT = /(^|\/)((SKILL|AGENTS|GEMINI)\.md|CLAUDE[^/]*\.md|security-checklist\.md)$|(^|\/)(agents|commands|skills|hooks|fragments|templates|prompts|rules|workflows|references)\/|^\.(claude|github)\//;
// GSD state and evidence under .planning/ (state.json, screenshots) are docs too; any config.json there stays code (it holds the gates).
const PLANNING_DATA = /^\.planning\/(?!(.*\/)?config\.json$).*\.(json|png|jpe?g|webp)$/i;
// The text of each blob id, from one git process: a process per file, or a lookup by path in a huge folder, ran past the
// hook timeout. null when git fails or the output cannot be read (the caller fails closed).
const MAX_PROMPT_BYTES = 4 << 20;
const MAX_IMPORT_REFS = 20000; // all prompt files together: more @-paths than this could outlast the hook timeout
const MAX_DIR_LINKS = 200; // each followed folder symlink scans every path of the commit
const MAX_TOTAL_BYTES = 64 << 20; // all prompt text read in one check
const MAX_LINKED_PATHS = 200000; // all paths reached through folder symlinks together
// a partial clone would fetch missing objects one by one: never fetch, and stop well before the hook's 30 s
const CHECK_MS = 20000; // the whole docs check, one deadline: the hook timeout is 30 s
const objOpts = (c, until) => ({ cwd: c.dir, env: { ...envFor(c.gd), GIT_NO_LAZY_FETCH: '1' }, timeout: Math.max(1, until - Date.now()), maxBuffer: 2 * MAX_TOTAL_BYTES });
function blobs(c, ids, until) {
  let out; try { out = execFileSync('git', ['cat-file', '--batch'], { ...objOpts(c, until), input: ids.map((id) => `${id}\n`).join(''), stdio: ['pipe', 'pipe', 'ignore'] }); } catch { return null; }
  const texts = new Map(); let o = 0;
  for (const id of ids) {
    const nl = out.indexOf(10, o); if (nl < 0) return null;
    const m = out.subarray(o, nl).toString().match(/^([0-9a-f]{40,64}) blob (\d+)$/); if (!m || m[1] !== id) return null;
    if (Number(m[2]) > MAX_PROMPT_BYTES) return null; // scanning it could outlast the hook timeout
    o = nl + 1; texts.set(id, out.subarray(o, o + Number(m[2])).toString()); o += Number(m[2]) + 1;
  }
  return texts;
}
// The docs test for this repo: also refuses the repo's neonflower.review_prompt_paths and files that a prompt file imports (@path).
// Any error in it fails closed: the hook lets a call through when it crashes.
function docsCheck(c, sha) {
  try { return docsTest(c, sha); } catch { return () => false; }
}
function docsTest(c, sha) {
  const until = Date.now() + CHECK_MS;
  const top = topOf(c) || c.dir;
  let j = {}; try { j = JSON.parse(fs.readFileSync(path.join(top, '.planning', 'config.json'), 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; j = commitConfig(c, sha) || {}; } // unreadable: its review_prompt_paths are unknown
  let extra = (j.neonflower || {}).review_prompt_paths || j['neonflower.review_prompt_paths'] || [];
  if (typeof extra === 'string') extra = extra.split(',');
  extra = extra.map((x) => String(x).trim().replace(/^\.\//, '')).filter(Boolean);
  const imported = new Set();
  // prompt files and their text come from the commit itself: not from the cwd (a subfolder lists only itself), not the
  // 1 MiB output limit of git(), not quoted non-ASCII names
  let ls; try { ls = { out: execFileSync('git', ['ls-tree', '-r', '-z', '--full-tree', sha], { ...objOpts(c, until), stdio: ['ignore', 'pipe', 'ignore'] }) }; } catch { ls = null; }
  if (!ls) return () => false; // the commit cannot be listed: nothing counts as docs
  const blobId = new Map(); // path -> blob id at sha
  const links = new Set(); const special = new Set(); // symlinks; symlinks and submodule pointers are never docs
  for (const e of String(ls.out).split('\0')) {
    const t = e.indexOf('\t'); if (t < 0) continue;
    const [mode, type, id] = e.slice(0, t).split(' '); const f = e.slice(t + 1);
    if (mode === '120000' || type === 'commit') special.add(f);
    if (mode === '120000') links.add(f);
    if (type === 'blob') blobId.set(f, id);
  }
  const dirs = []; // folders a prompt symlink points to: every file in them is a prompt file
  // a symlink at a prompt path, or one that makes a prompt folder (skills -> docs/sk), is a prompt file too
  // work items are [path, folder its @-imports resolve from]: a link's target is scanned again from the link's folder
  const seen = new Set(); const item = (x, b = path.dirname(x)) => { const k = `${x}\0${b}`; if (seen.has(k)) return null; seen.add(k); return [x, b]; };
  let todo = [...blobId.keys()].filter((f) => (PROMPT.test(f) && f.endsWith('.md')) || (links.has(f) && PROMPT.test(`${f}/`))).map((f) => item(f));
  const paths = [...blobId.keys()].sort(); // a folder's paths are one run in sorted order
  const viaLink = (r) => { for (let i = r.indexOf('/'); i > 0; i = r.indexOf('/', i + 1)) if (links.has(r.slice(0, i))) return true; return false; };
  let refCount = 0; let bytes = 0; let linked = 0; const texts = new Map(); // blob id -> text: each blob is read and counted once
  for (let depth = 0; depth < 10 && todo.length; depth++) {
    if (Date.now() > until) return () => false;
    const next = []; const fresh = blobs(c, [...new Set(todo.map(([f]) => blobId.get(f)).filter((id) => id && !texts.has(id)))], until);
    if (!fresh) return () => false;
    for (const [id, t] of fresh) { texts.set(id, t); if ((bytes += t.length) > MAX_TOTAL_BYTES) return () => false; }
    const push = (x, b) => { const it = item(x, b); if (it) next.push(it); };
    for (const [f, base] of todo) {
      if (Date.now() > until) return () => false;
      const text = texts.get(blobId.get(f)); if (text == null) continue; // not a file at sha
      // a symlink's blob is its target: the agent loads the target, so it counts like an import
      const refs = links.has(f) ? [text] : [...text.matchAll(/(?:^|\s)@([^\s`'"()]+)/g)].map((m) => m[1]).filter((x) => !x.startsWith('~'));
      if ((refCount += refs.length) > MAX_IMPORT_REFS) return () => false;
      for (const ref of refs) {
        const r = path.relative(top, path.resolve(top, path.isAbsolute(ref) ? ref : path.join(base, ref)));
        const outside = r === '..' || r.startsWith(`..${path.sep}`) || path.isAbsolute(r);
        // a link out of the repo, or to a fixed path, loads what the checkout's place decides: fail closed
        if (links.has(f) && (outside || path.isAbsolute(ref))) return () => false;
        if (outside) continue;
        if (!blobId.has(r) && viaLink(r)) return () => false; // a path through a folder symlink we did not follow
        imported.add(r); push(r);
        if (links.has(f) && blobId.has(r)) push(r, path.dirname(f));
        if (!links.has(f) || blobId.has(r)) continue;
        const d = r ? `${r}/` : ''; // '' = a link to the repo root: every file is a prompt file
        if (dirs.length >= MAX_DIR_LINKS) return () => false;
        if (dirs.some((x) => d.startsWith(x))) continue; // inside a folder already followed
        let lo = 0; let hi = paths.length;
        while (lo < hi) { const m = (lo + hi) >> 1; if (paths[m] < d) lo = m + 1; else hi = m; }
        let i = lo;
        for (; i < paths.length && paths[i].startsWith(d); i++) { if (++linked > MAX_LINKED_PATHS) return () => false; push(paths[i]); }
        if (i === lo) return () => false; // a target we cannot follow (through another symlink, or missing): fail closed
        dirs.push(d);
      }
    }
    todo = next;
  }
  if (todo.length) return () => false; // a chain of imports or links deeper than we read: fail closed
  return (f) => (f.endsWith('.md') || PLANNING_DATA.test(f)) && !PROMPT.test(f) && !imported.has(f) && !special.has(f)
    && !dirs.some((d) => f.startsWith(d)) && !extra.some((x) => f === x || f.startsWith(x.endsWith('/') ? x : `${x}/`));
}
const recordPath = (c, sha) => path.join(git(c, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'nf-reviews', `${sha}.json`);

const readJson = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
function recorded(c, sha) {
  const r = readJson(recordPath(c, sha), null);
  return Boolean(r && r.sha === sha && ((r.code_review === 'pass' && r.security_review === 'pass') || r.docs_only === true));
}
// The tree of <from> with the base changes that <sha> merged in since then (git merge-tree; conflicts stay as markers).
// A diff from it to <sha> holds only this branch's own changes since <from>: a base sync drops out, a conflict resolution stays.
function syncedTree(c, from, sha) {
  const b = base(c); const mb = b && git(c, 'merge-base', b, sha);
  if (!mb || ancestor(c, mb, from)) return from;
  const r = gitBig(c, ['merge-tree', '--write-tree', from, mb], [0, 1]); // 1 = conflicts, the tree keeps the markers
  return (r && String(r.out).split('\n')[0].trim()) || null;
}
function fixFiles(c, from, sha) {
  const t = syncedTree(c, from, sha);
  const out = t && git(c, 'diff', '--no-renames', '--no-relative', '--ignore-submodules=none', '--name-only', t, sha);
  return out == null ? null : out.split('\n').filter(Boolean);
}
// The nearest ancestor of sha (after the base) with a passing record, when only docs files changed since it.
function docsSinceRecord(c, sha) {
  const b = base(c); const docs = docsCheck(c, sha);
  const revs = (git(c, 'rev-list', '--max-count=1000', sha, ...(b ? [`^${b}`] : [])) || '').split('\n').filter(Boolean).slice(1);
  for (const r of revs) {
    if (!recorded(c, r)) continue;
    const files = fixFiles(c, r, sha);
    if (files && files.every(docs)) return { after: r, files };
  }
  return null;
}

function passes(c, sha) {
  if (recorded(c, sha) || docsSinceRecord(c, sha)) return true;
  const files = changed(c, sha, base(c));
  return files != null && files.length === 0; // nothing changed against the base: nothing to review
}

function hint(sha) {
  return `Review gate: commit ${sha.slice(0, 9)} has no passing review record. Run the Skill gsd-nf-review `
    + '(round 1 reviews the whole change, one full security review, later rounds code and security only the fix diff; it records the commit). '
    + `A change of only docs .md files (and .planning/ state .json or screenshots, never a config.json), not prompt files (against the base or since the last record): node ${__filename} docs-only. Then run this command again.`;
}

// --- review rounds: <git common dir>/nf-reviews/rounds/<reviewed sha>.json holds the rounds that reviewed <from>..<sha> ---
const roundsPath = (c, sha) => path.join(path.dirname(recordPath(c, sha)), 'rounds', `${sha}.json`);
const ancestor = (c, a, b) => git(c, 'merge-base', '--is-ancestor', a, b) !== null;
// Walk back from sha (round already checked each from is older): fix rounds (fixKind) link to.from, until a round of fullKind starts at or before the merge base mb.
function chain(c, sha, mb, fullKind, fixKind) {
  const out = []; let at = sha;
  for (let n = 0; n < 100; n++) {
    const es = readJson(roundsPath(c, at), []);
    const full = es.filter((e) => e.kind === fullKind && ancestor(c, e.from, mb)).pop();
    if (full) return [full, ...out];
    const fix = es.filter((e) => e.kind === fixKind).pop();
    if (!fix) return null;
    out.unshift(fix); at = fix.from;
  }
  return null;
}
const MAX_FIX_ROUNDS = 5;
// Fix rounds of the longest loop: a clean round (0 findings) ends a loop, and the next round reviews new work, so it starts
// a new loop. New work on a reviewed branch (verify docs, gap plans) does not add to an earlier loop; a long earlier loop
// still counts, so the cap cannot be reset by adding work.
function fixRounds(rounds) {
  let max = 0, n = 0;
  for (let i = 1; i < rounds.length; i++) { n = rounds[i - 1].findings ? n + 1 : 1; max = Math.max(max, n); }
  return max;
}
const PLAIN = (why) => `Review gate: ${why}. Say the push plainly in its own command: git push origin <branch> (or gh pr create / gh pr ready from the branch's folder).`;
const MOVED = (sub) => { const m = sub === NPM_VERSION ? sub : `git ${sub}`; return `Review gate: ${m} and the push (or PR) are in one command, so the gate would check the commit from before ${m}. Run ${m} in its own command first, then push in the next one.`; };

// --- command parsing ---
// A word starts at \b, or after a written line break or tab ('\ngit push' in a program text: \b sees one word "ngit").
const GIT = String.raw`(?:\b|(?<=\\[nrt]))git\b`, GH = String.raw`(?:\b|(?<=\\[nrt]))gh\b`;
const CALLS = new RegExp(`${GIT}|${GH}`), HAS_GH = new RegExp(GH);
const PUSHY = new RegExp(String.raw`${GIT}[\s\S]*\bpush\b|${GH}[\s\S]*\bpr\s+(?:-\S+\s+(?:[^\s-]\S*\s+)?)*(create|new|ready)\b`);
// The same two PR commands through gh api: a write to .../pulls, or a GraphQL mutation.
const API_WRITE = /(?:^|\s)(?:-[fF]|--(?:raw-)?field\b|--input\b|(?:-X|--method)[\s=]*["']?POST\b)/i;
const API_PULLS = /\/pulls\/?(?![\w/-])/;
const API_MUTATION = /\b(?:createPullRequest|markPullRequestReadyForReview)\b/;
const API_GET = /(?:-X|--method)[\s=]*["']?GET\b/i;
// git stash push sends nothing: only that one word is left out, so a push next to it still counts. (git -C stash push is a push.)
const STASH = new RegExp(String.raw`(${GIT}(?:[ \t]+-C[ \t]+[\w@%+=:,./~-]+)*[ \t]+stash[ \t]+)push\b`, 'g');
const pushy = (s) => PUSHY.test(s.replace(STASH, '$1')) || (HAS_GH.test(s) && (API_MUTATION.test(s) || (API_PULLS.test(s) && API_WRITE.test(s))));
// git commands that move a branch or HEAD: a push after one of them in the same command sends a commit the gate never saw.
const MOVES = new Set(['commit', 'merge', 'switch', 'checkout', 'reset', 'rebase', 'cherry-pick', 'revert', 'pull', 'am', 'update-ref']);
// npm version <new> commits and tags. Without a new version it only prints; --no-git-tag-version leaves git alone.
const NPM_VERSION = 'npm version';
function npmCommits(t, i) {
  const k = t.findIndex((x, j) => j >= i && /^(npm|pnpm|yarn)$/.test(path.basename(x)));
  if (k < 0) return false;
  const end = t.findIndex((x, j) => j > k && x.startsWith('#')), a = t.slice(k + 1, end < 0 ? undefined : end), v = a.indexOf('version');
  if (v < 0 || a.slice(0, v).some((x) => /^(run|run-script|exec|x|dlx|view|info|show|v|config|help|install|i|add)$/.test(x))) return false; // the word is an argument
  if (a.some((x) => /^(--no-git-tag-version|--git-tag-version=false|--help|-h)$/.test(x)) || (path.basename(t[k]) === 'npm' && a.some((x) => /^(-w|--workspaces?)(=|$)/.test(x)))) return false; // npm leaves git alone in a workspace
  return a.slice(v + 1).some((x) => !x.startsWith('-') || /^--(new-version|major|minor|patch|pre)/.test(x));
}
// em-run-step hands its text to a lane as an instruction and never runs it (2026-12-29: "push a tag" in that text was refused).
// Only when the whole command is this one call: plain words and quotes without escapes or substitutions, no separator, no heredoc.
const DQ = String.raw`"(?:[^"\\${'`'}$]|\$(?=\w)|\$\{\w+\})*"`, WORD = String.raw`(?:[\w@%+=:,./~-]|\$(?=\w)|\$\{\w+\}|'[^']*'|${DQ})+`;
const EM_CALL = new RegExp(String.raw`^\s*(?:[A-Za-z_]\w*=(?:${WORD})?[ \t]+)*node[ \t]+(?!["']*-)(?=["']?(?:\S*\/)?em-run-step\.cjs["']?[ \t])${WORD}(?:[ \t]+${WORD})*\s*$`);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
const DATA = new Set(['cat', 'tee', 'git', 'gh', 'head', 'tail', 'sed', 'awk', 'grep', 'wc', 'jq', 'read', 'mapfile', 'sort', 'uniq', 'diff', 'base64', 'printf', 'echo']);
// Something that runs the text it is given: `… | bash`, or bash, source, . and eval in front of $( ), <( ) or a backtick.
const RUNNER = String.raw`(?:\S*\/)?(?:bash|sh|zsh|dash|ksh)`;
const PIPED = new RegExp(String.raw`\|&?\s*(?:(?:sudo|env|nohup|command|exec|\w+=\S*)\s+)*${RUNNER}(?![\w./-])`, 'g');
const RUNS_NEXT = new RegExp(String.raw`(?:^|[\s;&|({])(?:${RUNNER}|eval|source|\.)\s+(?:-\S+\s+)*["']?$`);
// Heredocs: a body fed to a shell is commands (kept); a body fed to cat, tee, git commit -F and similar is data (cut);
// a body fed to anything else (python, node, ssh, xargs) is a wrapper when it mentions a push. Two rules on top:
// a Python body that can only read and write text is data too, when the rest of the command cannot run what it writes or prints;
// data with a push in it is a wrapper when the same command also runs the file it is written to.
const PY_LIBS = 're|json|pathlib|textwrap|string|datetime|collections|itertools|math|hashlib|difflib|csv|html|glob';
const PY_IMPORT = new RegExp(String.raw`^[ \t]*(?:from[ \t]+(?:${PY_LIBS})[ \t]+import[ \t]+\w+(?:[ \t]*,[ \t]*\w+)*|import[ \t]+(?:${PY_LIBS})(?:[ \t]*,[ \t]*(?:${PY_LIBS}))*)[ \t]*$`, 'gm');
const PY_STRING = /#[^\n]*|(?<!\w)([a-zA-Z]{0,2})('''(?:\\[^]|[^\\])*?'''|"""(?:\\[^]|[^\\])*?"""|'(?:\\[^]|[^'\\\n])*'|"(?:\\[^]|[^"\\\n])*")/g;
// git's own files (.git, .githooks, a git config file): git reads them itself, so text for them is not only text. Not .gitignore, .github or repo.git.
const GIT_OWN = /(?<![\w.-])\.git(?:hooks|config)?(?![\w-])|\.git[\\/]|\bgitconfig\b|\bgit\/config\b/i;
function pyTextOnly(body) {
  if (body.length > 200000 || GIT_OWN.test(body)) return false;
  // strings are data, but an f-string holds code; what is left must not reach a way to run something
  const code = body.replace(PY_STRING, (m, p, q) => (p && /f/i.test(p) ? ` ${q.replace(/^['"]+|['"]+$/g, '')} ` : ' 0 ')).replace(PY_IMPORT, '');
  return !/['"\\]|[^\x00-\x7f]|__|\b(?:import|os|sys|exec\w*|eval|getattr|attrgetter|methodcaller|vars|globals|locals|builtins|modules|subprocess|popen|system|spawn\w*|loader|codecs|io|get_field|formatter)\b/i.test(code);
}
// Commands that never run a file they are given.
const READS = new Set(['cat', 'tee', 'git', 'gh', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'rg', 'wc', 'jq', 'sort', 'uniq', 'diff', 'cmp', 'base64', 'printf', 'echo', 'ls', 'cd', 'pwd', 'mkdir',
  'touch', 'chmod', 'cp', 'mv', 'ln', 'stat', 'file', 'cut', 'tr', 'true', 'test', '[', 'shellcheck', 'sha256sum', 'du', 'date', 'export', 'set']);
const SYNTAX = /^(?:(?:bash|sh|zsh|dash|ksh)\s+-n|node\s+(?:--check|-c))\s/; // reads a script, does not run it
const KEYWORD = /^(?:(?:if|then|elif|else|do|while|until|time|coproc|!)\s+)+/;
const parts = (cmd) => cmd.split(/[<>$]\(|&&|\|\||[;&|\n(){}`]/).map((x) => x.trim().replace(KEYWORD, '')).filter(Boolean);
// a target stands on the same line: echo '==>' does not take the next line
const noTargets = (x) => x.replace(/\d{0,3}>&\d+|&?\d{0,3}>[>|]?[^\S\n]*[^\s;&|<>()]+/g, ' ');
// The rest of a command with a Python text body: only plain reading commands, no prefix (nohup, env, VAR=x cmd), no second Python.
const LOOKS = new Set(['cat', 'head', 'tail', 'grep', 'wc', 'ls', 'echo', 'printf', 'cd', 'pwd', 'mkdir', 'diff', 'cmp', 'true', 'test', '[', 'stat', 'shellcheck']);
const LOOKS_GIT = /^git\s+(?:status|diff|log|show|add|rev-parse|ls-files)(?:\s|$)/;
const SETS = /^(?!PATH=|BASH_ENV=|ENV=|LD_|GIT_)[A-Za-z_]\w*=\S*$/;
function onlyReads(cmd) {
  let py = 0;
  return parts(noTargets(cmd.replace(/["']/g, ''))).every((x) => {
    if (/^python[\d.]*(\s+-[IBSEsuq]*)*$/.test(x)) return ++py === 1;
    return LOOKS.has(x.split(/\s/)[0]) || LOOKS_GIT.test(x) || SYNTAX.test(x) || SETS.test(x);
  });
}
// Does the command (without heredoc bodies) run the file that a body was written to? openers: the lines with such a body.
const PAGE = /\.(md|txt|json|html|ya?ml|csv|css)$/i; // run only when a shell is told to
function runsWritten(cmd, openers) {
  const plain = (x) => x.replace(/["']/g, ''); const names = new Set();
  const add = (x) => { const b = path.basename(x); if (b && x !== '/dev/null') names.add(b); };
  for (const l of [...openers, ...cmd.split('\n').filter((x) => /^\s*[)}]/.test(x))].map(plain)) {
    for (const m of l.matchAll(/>[>|]?\s*([^\s;&|<>()]+)/g)) add(m[1]);
    for (const m of l.matchAll(/\btee\s+([^;&|<>()\n]+)/g)) for (const x of tokens(m[1])) if (!x.startsWith('-')) add(x);
  }
  if (!names.size) return false;
  const segs = parts(noTargets(plain(cmd))); const hit = (x) => names.has(path.basename(x));
  for (const x of segs) {
    const t = tokens(x); const m = /^(\w+)=(.+)$/.exec(t.length === 1 ? t[0] : '');
    if (m && names.has(`$${m[1]}`)) add(m[2]);
    if (m && hit(m[2])) names.add(`$${m[1]}`).add(`\${${m[1]}}`);
    if (/^(cp|mv|ln|install)$/.test(t[0]) && t.some(hit)) t.slice(1).forEach(add);
  }
  const all = [...names]; const script = all.some((n) => !PAGE.test(n)); const named = segs.some((x) => tokens(x).some(hit));
  const runs = (x) => {
    if (SYNTAX.test(x)) return false;
    const t = tokens(x); const i = cmdStart(t, {}); const w = word(t, i);
    if (!w || /^\d/.test(w)) return t.some((y) => !/^\w+=/.test(y) && hit(y)); // a prefix took the name: nohup $F, timeout -s KILL 60 ./x
    if (hit(t[i])) return true;
    if (READS.has(w)) return false;
    const shell = SHELLS.has(w) || w === 'source' || w === '.';
    if (shell || /^(python[\d.]*|node|perl|ruby)$/.test(w)) {
      let k = i + 1;
      while (k < t.length && /^[-+<]/.test(t[k])) {
        if (shell && /^-[a-zA-Z]*c$/.test(t[k])) return runs(t.slice(k + 1).join(' '));
        k += /^[-+]o$/.test(t[k]) ? 2 : 1;
      }
      if (k >= t.length) return shell && named; // it reads its commands from a pipe
      return hit(t[k]) || (shell && script && /[$*?[]/.test(path.basename(t[k])));
    }
    // programs that start the file they are given; the first group also runs what a pipe gives it
    const rest = t.slice(i + 1);
    if (rest.some((y) => READS.has(y))) return false;
    if (/^(xargs|parallel|ssh|eval|docker|su|at)$/.test(w)) return named;
    return /^(find|setsid|flock|watch|strace|script|tmux|screen|npx|bunx|bun|deno|tsx|uv|make|bats|fish|doas|chroot|stdbuf|ionice|taskset)$/.test(w) && rest.some((y) => hit(y) && (!PAGE.test(y) || rest.some((z) => SHELLS.has(z))));
  };
  return segs.some(runs);
}
function heredocs(s, depth = 0) {
  const noJoin = () => { out[out.length - 1] = out[out.length - 1].replace(/\\+$/, ''); }; // the line after a body never joins the line before it
  const out = []; const ends = []; const loose = []; let wrapper = false; let written = false; const held = []; // loose: cut lines whose $( ) and backticks the shell still runs
  for (const line of s.split('\n')) {
    if (ends.length) {
      const e = ends[0];
      if (line.replace(/^\t+/, '').trim() === e.word) {
        if (e.py && e.pushy) { if (pyTextOnly(e.py.join("\n"))) written = true; else wrapper = true; }
        ends.shift(); noJoin(); continue;
      }
      if (e.py) { e.py.push(line); e.pushy = e.pushy || pushy(line); continue; }
      if (e.mode === 'cut' && pushy(line)) held.push(e.line);
      if (e.mode === 'keep') out.push(line); else if (e.mode === 'runner' && pushy(line)) wrapper = true;
      if (e.mode !== 'keep' && !e.quoted) loose.push(line);
      continue;
    }
    out.push(line);
    // quoted strings and $(( )) are not heredoc markers; the quoted word right after << is
    const vis = line.replace(/\$\(\([^]*?\)\)/g, '').replace(/(?<!<<-?\s*)("(?:[^"\\]|\\.)*"|'[^']*')/g, '""');
    for (const m of vis.matchAll(/<<(?!<)-?\s*(['"]?)([\w.-]+)\1/g)) {
      const t = tokens(vis.slice(0, m.index).split(/&&|\|\||[;&|(]/).pop()); const w = word(t, cmdStart(t, {}));
      const run = vis.slice(m.index).split(/&&|\|\||;/)[0].search(PIPED) >= 0 || RUNS_NEXT.test(vis.slice(0, m.index).replace(/(?:[$<]\(|`)[^()`]*$/, ''));
      // only a quoted body at the top level: the shell changes nothing in it, and its output is not run as a command
      const py = !run && m[1] && depth === 0 && /^python[\d.]*$/.test(w) && t.slice(cmdStart(t, {}) + 1).every((x) => /^-[IBSEsuq]*$/.test(x)) && !/\$\(|`|[<>]\(/.test(out.join('\n'));
      ends.push({ word: m[2], quoted: !!m[1], py: py ? [] : null, line, mode: SHELLS.has(w) || run ? 'keep' : DATA.has(w) ? 'cut' : 'runner' });
      out[out.length - 1] = out[out.length - 1].split(m[0]).join(' '); // read once: a nested check would cut what follows as a second body
    }
  }
  const rest = out.join('\n');
  if (ends.some((e) => e.py && e.pushy) || (written && (GIT_OWN.test(rest) || !onlyReads(rest)))) wrapper = true; // a body without its end mark is not read
  if (held.length && (rest.search(PIPED) >= 0 || runsWritten(rest, held))) wrapper = true;
  // `git \` + line break + `push` is one line. Not after a #: a comment does not continue, joining would hide the next line.
  const text = out.join('\n').replace(/\\([^])/g, (m, c, at, all) => (c === '\n' && !all.slice(all.lastIndexOf('\n', at) + 1, at).includes('#') ? '' : m));
  return { text, loose: loose.join('\n'), wrapper };
}
// The outermost $( ), <( ), >( ) and backtick pairs that the shell runs, also inside double quotes: { text, at }. Single quotes,
// comments and escaped marks are text. body: a heredoc body, where quotes and # mean nothing. No recursion: any depth is safe.
function substitutions(s, body = false) {
  const found = []; const stack = []; let cur = { dq: false, open: 0 }; let from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]; const top = body && !stack.length; const bare = !cur.dq && !top;
    if (c === '\\') i++;
    else if (c === "'" && bare) { const e = s.indexOf("'", i + 1); if (e > 0) i = e; }
    else if (c === '"' && !top) cur.dq = !cur.dq;
    else if (c === '#' && bare && (i === 0 || /[\s;(]/.test(s[i - 1]))) { const e = s.indexOf('\n', i); i = e < 0 ? s.length : e - 1; }
    else if (c === '`') {
      const b = i + 1; for (i = b; i < s.length && s[i] !== '`'; i++) if (s[i] === '\\') i++;
      if (!stack.length) found.push({ text: s.slice(b, i).replace(/\\([`$\\])/g, '$1'), at: b - 1 });
    } else if (s[i + 1] === '(' && (c === '$' || (bare && (c === '<' || c === '>')))) {
      if (!stack.length) from = i;
      stack.push(cur); cur = { dq: false, open: 0 }; i++;
    } else if (c === '(' && bare) cur.open++;
    else if (c === ')' && bare && stack.length && cur.open-- === 0) { cur = stack.pop(); if (!stack.length) found.push({ text: s.slice(from + 2, i), at: from }); }
  }
  if (stack.length) found.push({ text: s.slice(from + 2), at: from });
  return found;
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
  if (all) {
    const heads = git(c, 'for-each-ref', '--format=%(refname)', 'refs/heads');
    if (heads === null) return [{ c, deny: PLAIN('cannot list the branches this pushes') }];
    for (const r of heads.split('\n').filter(Boolean)) out.push({ c, rev: r });
  }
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

// The command words of a gh call may stand behind flags (gh pr -R o/r create): 'create', 'ready', 'api' (a PR write) or null.
// raw: the unparsed text, because a GraphQL query is quoted prose to the parser.
function ghCall(t, i, raw = '') {
  const words = []; const args = [];
  for (let k = i + 1; k < t.length; k++) {
    if (words.length === 2 || (words[0] === 'api')) args.push(t[k]);
    else if (!t[k].startsWith('-')) words.push(t[k]);
    else { args.push(t[k]); if (!t[k].includes('=') && (t[k].startsWith('--') || t[k].length === 2) && k + 1 < t.length) args.push(t[++k]); }
  }
  const [noun, verb] = words;
  if (noun === 'pr' && /^(create|new|ready)$/.test(verb || '')) return { kind: verb === 'ready' ? 'ready' : 'create', args };
  const a = args.join(' ');
  if (noun === 'api' && ((API_PULLS.test(a) && API_WRITE.test(a) && !API_GET.test(a)) || (/\bgraphql\b/.test(a) && API_MUTATION.test(raw)))) return { kind: 'api', args };
  return null;
}
function ghTarget(c, { kind, args: a }) {
  if (kind === 'api') return [{ c, deny: PLAIN('gh api opens a PR or marks it ready, and the gate cannot tell for which commit') }];
  const val = (...k) => { for (let j = 0; j < a.length; j++) { if (k.includes(a[j])) return a[j + 1] || ''; for (const x of k) if (a[j].startsWith(`${x}=`)) return a[j].slice(x.length + 1); } return undefined; };
  if (kind === 'create') {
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
// 'maybe' when there is a repo that git does not answer for, and git has no such command: an alias that only the push can see.
function aliasPushes(c, sub, depth) {
  for (let n = 0; n < 5; n++) {
    if (!sub || sub === 'push' || GIT_BUILTIN.has(sub)) return sub === 'push';
    const a = git(c, 'config', '--get', `alias.${sub}`);
    if (!a) return git(c, 'rev-parse', '--git-dir') === null && repoAbove(c.dir) && fs.statSync(c.dir).isDirectory() && !(run('git', ['--list-cmds=main,others'], '/') || '').split('\n').includes(sub) && 'maybe';
    if (a.startsWith('!')) { const r = analyze(a.slice(1), c.dir, depth + 1); return r.items.length > 0 || r.wrapper || r.direct > 0 || r.varDir; }
    const g = gitSub(['git', ...a.split(/\s+/)], 0, c);
    if (g.deny) return true;
    sub = g.sub;
  }
  return true;
}

// The git command that moves a branch behind sub (itself, or through aliases), else ''.
function movesBranch(c, sub, args, depth) {
  for (let n = 0; n < 5 && sub; n++) {
    if (sub === 'checkout' && args.includes('--') && args[args.length - 1] !== '--') return ''; // files only
    if (sub === 'symbolic-ref') return args.filter((x) => !x.startsWith('-')).length > 1 || args.some((x) => /^(-d|--delete)$/.test(x)) ? sub : ''; // else it reads
    if (MOVES.has(sub)) return sub;
    if (sub === 'branch') return args.some((x) => /^(-[a-zA-Z]*[fMC]|--force)$/.test(x)) ? sub : '';
    if (sub === 'fetch') return args.filter((x) => !x.startsWith('-')).slice(1).some((x) => /:(?!refs\/remotes\/)/.test(x)) ? sub : ''; // <src>:<branch>
    if (sub === 'push' || GIT_BUILTIN.has(sub)) return '';
    const a = git(c, 'config', '--get', `alias.${sub}`);
    if (!a) return '';
    if (a.startsWith('!')) return analyze(a.slice(1), c.dir, depth + 1).moves;
    const g = gitSub(['git', ...a.split(/\s+/)], 0, c); sub = g.sub; args = [...(g.args || []), ...args];
  }
  return '';
}

// Quoted strings run as commands: bash|sh|zsh -c '<str>' and eval '<str>'. They are parsed again, not treated as prose.
const INNER = /(\b(?:bash|sh|zsh|dash|ksh)\s+(?:-[a-zA-Z]+\s+)*-[a-zA-Z]*c\s+|\beval\s+)("(?:[^"\\]|\\.)*"|'[^']*')/g;
const unq = (q) => (q[0] === '"' ? q.slice(1, -1).replace(/\\(["\\$`])/g, '$1') : q.slice(1, -1));

// Everything a command would push or open: items { c, rev } or { c, deny }, how many push/PR commands the parser read,
// how many the raw text holds, whether a wrapper hides one, and every folder it visits.
function analyze(text, cwd, depth = 0) {
  const res = { items: [], cmds: 0, direct: 0, wrapper: false, varDir: false, moves: '', dirs: [cwd] };
  if (EM_CALL.test(text)) return res;
  if (depth > 3) { res.wrapper = pushy(text); return res; }
  const h = heredocs(text, depth);
  res.wrapper = h.wrapper;
  // A push inside a substitution is refused, whatever quotes stand around it (2026-12-24: echo "$(git push …)" passed as prose).
  for (const x of [...substitutions(h.text), ...substitutions(h.loose, true).map((y) => ({ text: y.text }))]) {
    const p = pushy(x.text);
    if (!p && (x.at === undefined || !/\b(git|npm|pnpm|yarn)\b/.test(x.text))) continue;
    const r = analyze(x.text, cwd, depth + 1);
    if (x.at !== undefined) res.moves = res.moves || r.moves;
    if (!p) continue;
    if (r.items.length || r.direct || r.wrapper || (x.at !== undefined && RUNS_NEXT.test(h.text.slice(Math.max(0, x.at - 200), x.at)))) { res.wrapper = true; res.varDir = res.varDir || r.varDir; res.dirs.push(...r.dirs); }
  }
  // text piped into a shell is commands: echo "git push …" | bash
  const mask = h.text.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, (q) => 'x'.repeat(q.length));
  let b = 0;
  for (const m of mask.matchAll(/&&|\|\||[;\n]|$/g)) {
    const p = mask.slice(b, m.index).search(PIPED);
    if (p >= 0 && pushy(h.text.slice(b, b + p))) res.wrapper = true;
    b = m.index + m[0].length;
  }
  const inner = []; const used = new Set();
  const scan = new RegExp(`${INNER.source}|"(?:[^"\\\\]|\\\\.)*"|'[^']*'`, 'g'); // a quoted string is consumed whole, so a -c inside prose stays prose
  const pre = h.text.replace(scan, (m, p, q) => (p === undefined ? m : (inner.push(unq(q)), `${p}__INNER${inner.length - 1}__`)));
  // other quoted text is prose, unless it mentions a push and goes to a command that may run it (ssh, python -c, xargs)
  for (const m of pre.matchAll(/"(?:[^"\\]|\\.)*"|'[^']*'/g)) {
    if (!pushy(m[0])) continue;
    const t = tokens(unquote(pre.slice(0, m.index)).split(/&&|\|\||[;&|\n(]/).pop());
    if (!HARMLESS.has(word(t, cmdStart(t, {})))) res.wrapper = true;
  }
  let s = unquote(pre);

  // raw pass: split at every separator and substitution; a push here that the parser misses is hidden
  for (const seg of s.split(/\$\(|`|&&|\|\||[;&|\n(){}]/)) {
    const t = tokens(seg); const i = cmdStart(t, {}); const w = word(t, i);
    if (!HARMLESS.has(w) && /\bgh\b.*\bapi\b.*\bgraphql\b/.test(seg) && API_MUTATION.test(text)) res.wrapper = true; // the query is quoted, so seg lost it
    if (!pushy(seg) || (!PUSHY.test(seg) && API_GET.test(seg))) continue;
    if (w === 'git' && gitSub(t, i, { dir: '/' }).sub === 'push') res.direct++;
    else if (w === 'gh' && ghCall(t, i)) res.direct++;
    else if (!HARMLESS.has(w)) res.wrapper = true;
  }

  while (/\$\([^()]*\)/.test(s)) s = s.replace(/\$\([^()]*\)/g, '$SUB');
  s = s.replace(/`[^`]*`/g, '$SUB').replace(/\d*>&\d+|&>>?[^\S\n]*\S+|\d*>>?[^\S\n]*\S+|(?<!<)<(?!<)[^\S\n]*\S+/g, ' '); // redirections are not arguments; a target stands on the same line
  let dir = cwd; let gd;
  // after a git command that moves the branch, the commit the gate can read is not the one that is sent
  const send = (items) => res.items.push(...items.map((x) => (res.moves ? { ...x, deny: MOVED(res.moves) } : x)));
  for (const seg of s.split(/&&|\|\||[;&|\n]/)) {
    const t = tokens(seg); const env = {}; const i = cmdStart(t, env); const w = word(t, i);
    // behind a keyword or a wrapper too (then git commit, xargs git commit): the push parser leaves those to the raw pass above
    const mi = w === 'git' || (!HARMLESS.has(w) && !/^\s*#/.test(seg)) ? t.findIndex((x, k) => k >= i && path.basename(x) === 'git') : -1;
    if (mi >= 0) { const g = gitSub(t, mi, { dir, gd }); res.moves = res.moves || (g.deny ? '' : movesBranch(g.c, g.sub, g.args, depth)); }
    if (!HARMLESS.has(w) && !/^\s*#/.test(seg) && npmCommits(t, i)) res.moves = res.moves || NPM_VERSION;
    if (/(?:^|\s)gh\s+(?:pr\s+checkout|co)\b/.test(seg) && (w === 'gh' || !HARMLESS.has(w))) res.moves = res.moves || 'checkout';
    const hid = /__INNER(\d+)__/.exec(seg); if (hid && !SHELLS.has(w) && w !== 'eval') res.moves = res.moves || analyze(inner[Number(hid[1])], dir, depth + 1).moves;
    if ((w === 'cd' || w === 'pushd') && t[i + 1] && t[i + 1] !== '-') { if (t[i + 1].includes('$')) res.varDir = true; dir = path.resolve(dir, home(t[i + 1])); res.dirs.push(dir); continue; }
    if (w === 'export') { for (const x of t.slice(i + 1)) if (x.startsWith('GIT_DIR=')) { if (x.includes('$')) res.varDir = true; gd = path.resolve(dir, home(x.slice(8))); } continue; }
    if ((env.GIT_DIR || '').includes('$')) res.varDir = true;
    const c = { dir, gd: env.GIT_DIR ? path.resolve(dir, home(env.GIT_DIR)) : gd };
    const ph = t.slice(i + 1).map((x) => /^__INNER(\d+)__$/.exec(x)).find(Boolean);
    if ((SHELLS.has(w) || w === 'eval') && ph) {
      used.add(Number(ph[1]));
      const r = analyze(inner[Number(ph[1])], dir, depth + 1);
      send(r.items); res.moves = res.moves || r.moves; res.cmds += r.cmds; res.direct += r.direct; res.wrapper = res.wrapper || r.wrapper; res.varDir = res.varDir || r.varDir; res.dirs.push(...r.dirs);
    } else if (w === 'git') {
      const g = gitSub(t, i, c);
      if (t.some((x, k) => k > i && x.includes('$') && (/^(-C|--git-dir)$/.test(t[k - 1]) || x.startsWith('--git-dir=')))) res.varDir = true;
      if (g.deny) { res.cmds++; res.items.push({ c: g.c, deny: g.deny }); continue; }
      if (g.sub === 'push') { res.cmds++; send(pushTargets(g.c, g.args).map((x) => ({ ...x, push: true }))); continue; }
      const al = aliasPushes(g.c, g.sub, depth);
      if (al) { if (al !== 'maybe') res.cmds++; res.items.push({ c: g.c, push: al === true, deny: PLAIN(`git ${g.sub} is an alias that pushes, or one that the gate cannot read`) }); }
    } else if (w === 'gh') {
      const call = ghCall(t, i, text);
      if (call) { res.cmds++; send(ghTarget(c, call)); }
    }
  }
  // a -c or eval string the parser did not reach (inside $( ), a pipe into a shell) is hidden when it mentions a push
  inner.forEach((x, k) => { if (!used.has(k) && pushy(x)) res.wrapper = true; });
  return res;
}

const HARMLESS = new Set(['echo', 'printf', 'grep', 'egrep', 'fgrep', 'rg', 'cat', 'sed', 'awk', 'head', 'tail', 'less', 'wc', 'jq', 'true', 'test', '[', 'git', 'gh']);

function verdict(input) {
  const raw = String(((input && input.tool_input) || {}).command || '');
  if (!CALLS.test(raw)) return null;
  const cwd = (input && input.cwd) || process.cwd();
  if (!fs.existsSync(cwd)) return null;
  // an apostrophe in a comment line (# don't) pairs with a later quote and hides what is between: read the command without them too
  return judge(raw, cwd) || (/^\s*#.*['"`]/m.test(raw) ? judge(raw.replace(/^\s*#.*$/gm, ''), cwd) : null);
}
// The branch has .githooks/pre-push but this copy does not hold it (sparse, or without a checkout): git then skips the check
// without a word. A core.hooksPath that leads to a pre-push elsewhere is fine. Returns the refusal, or null.
// Not seen: a branch with the file that is sent from a checkout of a branch without it.
function hooksMissing(c) {
  if (!git(c, 'rev-parse', '--verify', '--quiet', 'HEAD:.githooks/pre-push')) return null;
  const top = topOf(c);
  if (top && fs.existsSync(path.join(top, '.githooks', 'pre-push'))) return null;
  const p = git(c, 'config', '--type=path', '--get', 'core.hooksPath');
  if (p && fs.existsSync(path.resolve(top || c.dir, p, 'pre-push'))) return null;
  const why = `Review gate: this repo checks each push with .githooks/pre-push, but the copy in ${top || c.dir} does not hold that file, so the push would go out unchecked.`;
  if (!top || git({ dir: top }, 'rev-parse', '--is-inside-work-tree') !== 'true') return `${why} Push from a worktree of the branch.`;
  return `${why} Restore it: git -C '${top}' checkout HEAD -- .githooks (in a sparse copy first: git -C '${top}' sparse-checkout add .githooks). Then push again.`;
}
function judge(raw, cwd) {
  const r = analyze(raw, cwd);
  if (r.varDir && (r.cmds > 0 || r.direct > 0 || r.wrapper)) return PLAIN('the folder is in a variable, so the gate cannot tell which repo this pushes');
  if ((r.wrapper || r.direct > r.cmds) && (r.dirs.some((d) => fs.existsSync(d) && gated({ dir: d })) || r.items.some((x) => gated(x.c)))) {
    return PLAIN('this command pushes or opens a PR in a way the gate cannot read (a wrapper, a subshell or a substitution)');
  }
  const hooks = new Map();
  for (const it of r.items) {
    // a folder that this command makes first (git worktree add): the folder the command starts in decides
    const there = fs.existsSync(it.c.dir);
    // before the question whether the repo is gated: its own check counts in every repo that has one
    if (there && it.push) {
      const k = `${it.c.dir}\0${it.c.gd || ''}`;
      if (!hooks.has(k)) hooks.set(k, hooksMissing(it.c)); // once per folder: push --all has an item per branch
      if (hooks.get(k)) return hooks.get(k);
    }
    if (!(there ? gated(it.c, it.rev) : gated({ dir: cwd }))) continue;
    if (it.deny) return it.deny;
    if (!there) return PLAIN(`the folder ${it.c.dir} does not exist yet`);
    const sha = git(it.c, 'rev-parse', '--verify', '--quiet', `${it.rev}^{commit}`);
    if (!sha && git(it.c, 'rev-parse', '--git-dir') === null) return 'Review gate: git does not answer for this repo (safe.directory or safe.bareRepository), so the gate cannot tell which commit this pushes. Push from a checkout that git accepts without -c safe.*.';
    if (!sha) return PLAIN(`cannot tell which commit '${it.rev}' is`);
    if (!passes(it.c, sha)) return hint(sha) + (git(it.c, 'rev-parse', '--show-toplevel') ? '' : ' This folder has no checkout, so the gate cannot see whether the repo is gated: push from a worktree of the branch.');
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
  if (argv[0] === 'fix-diff') {
    // the file names are root-relative: from a subfolder they match nothing and the diff comes out empty
    c.dir = git(c, 'rev-parse', '--show-toplevel');
    if (!c.dir) { console.error('review gate: fix-diff needs a work tree (not inside .git or a bare repo)'); return 2; }
    const from = git(c, 'rev-parse', '--verify', '--quiet', `${opt('--from') || ''}^{commit}`);
    const t = from && syncedTree(c, from, sha);
    if (!t) { console.error('review gate: usage: fix-diff --from <last reviewed commit>'); return 2; }
    const files = fixFiles(c, from, sha);
    if (files == null) { console.error('review gate: git diff failed'); return 1; }
    // process.exit() cuts an async stdout pipe after 64 KiB: write synchronously
    const out = (x) => { const buf = Buffer.from(x); for (let o = 0; o < buf.length;) { try { o += fs.writeSync(1, buf, o); } catch (e) { if (e.code !== 'EAGAIN') throw e; } } };
    if (argv.includes('--name-only')) { out(files.map((f) => `${f}\n`).join('')); return 0; }
    // .gitattributes -diff, diff.external and textconv must not hide a change: plain text diff; real binaries (a NUL byte) by name
    const bin = files.filter((f) => [t, sha].some((r) => { const b = gitBig(c, ['cat-file', 'blob', `${r}:${f}`]); return b && b.out.subarray(0, 8000).includes(0); }));
    const text = files.filter((f) => !bin.includes(f));
    if (text.length) {
      const d = gitBig(c, ['diff', '--no-renames', '--text', '--no-ext-diff', '--no-textconv', t, sha, '--', ...text.map((f) => `:(literal)${f}`)]);
      if (!d) { console.error('review gate: git diff failed'); return 1; }
      out(d.out);
    }
    for (const f of bin) out(`Binary file changed (review it by hand): ${f}\n`);
    return 0;
  }
  if (!['record', 'docs-only', 'round'].includes(argv[0])) { console.error('usage: review-gate.cjs round|record|docs-only|check (see the header)'); return 2; }
  // a round logs the review of HEAD; its fixes may already sit uncommitted in the tree (code-review --fix)
  const dirty = argv[0] === 'round' ? '' : git(c, 'status', '--porcelain', '--untracked-files=no');
  if (dirty === null) { console.error('review gate: git status failed, so uncommitted changes cannot be ruled out.'); return 1; }
  if (dirty) { console.error('review gate: uncommitted changes. Commit the review fixes first; a record covers one commit.'); return 1; }
  const def = base(c); const b = base(c, opt('--base'));
  // --base may only widen the review: it must be at or before the merge base with the default base
  const defMb = def && git(c, 'merge-base', def, sha);
  if (opt('--base') && def && !(defMb && git(c, 'rev-parse', '--verify', '--quiet', `${opt('--base')}^{commit}`) && ancestor(c, opt('--base'), defMb))) {
    console.error(`review gate: --base ${opt('--base')} must be at or before the merge base with ${def}`); return 1;
  }
  if (argv[0] === 'docs-only') {
    const since = docsSinceRecord(c, sha);
    if (since) { write(c, sha, { docs_only: true, after: since.after, note: `docs-only since the record of ${since.after.slice(0, 9)}, no review`, files: since.files }); return 0; }
    const files = changed(c, sha, b);
    if (files == null) { console.error('review gate: no base branch found (origin/HEAD, origin/main, origin/master). Pass --base <ref>.'); return 1; }
    const docs = docsCheck(c, sha); const bad = files.filter((f) => !docs(f));
    if (bad.length) { console.error(`review gate: not docs-only, these need both reviews: ${bad.join(', ')}`); return 1; }
    write(c, sha, { docs_only: true, note: 'docs-only, no review', files });
    return 0;
  }
  const mb = b && git(c, 'merge-base', b, sha);
  if (!mb) { console.error('review gate: no base branch found (origin/HEAD, origin/main, origin/master). Pass --base <ref>.'); return 1; }
  if (argv[0] === 'round') {
    const kind = argv[1]; const findings = Number(opt('--findings')); const f = opt('--from');
    if (!['code', 'security', 'security-fix'].includes(kind) || !f || !Number.isInteger(findings) || findings < 0) {
      console.error('review gate: usage: round code|security|security-fix --from base|<rev> --findings N (0+)'); return 2;
    }
    const from = f === 'base' ? mb : git(c, 'rev-parse', '--verify', '--quiet', `${f}^{commit}`);
    if (!from || from === sha || !ancestor(c, from, sha)) { console.error(`review gate: --from ${f} must be an older commit of this branch (or base)`); return 1; }
    if (kind === 'security' && !ancestor(c, from, mb)) { console.error('review gate: the full security review covers the whole change: --from base'); return 1; }
    const p = roundsPath(c, sha);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify([...readJson(p, []), { kind, from, to: sha, findings, date: new Date().toISOString() }], null, 2) + '\n');
    console.log(`review gate: ${kind} round ${from.slice(0, 9)}..${sha.slice(0, 9)}, ${findings} findings`);
    return 0;
  }
  const code = chain(c, sha, mb, 'code', 'code');
  const sec = chain(c, sha, mb, 'security', 'security-fix');
  const gap = !code ? 'the code review rounds do not cover every commit from the merge base to HEAD (round code --from base, then --from <last reviewed commit>)'
    : !sec ? 'no full security review (round security --from base) with every later fix re-checked (round security-fix --from <last reviewed commit>)'
      : code[code.length - 1].findings || sec[sec.length - 1].findings ? 'the last round on HEAD has findings: fix them, commit, review the fix diff' : null;
  if (gap) { console.error(`review gate: ${gap}.`); return 1; }
  if (Math.max(fixRounds(code), fixRounds(sec)) > MAX_FIX_ROUNDS && !opt('--owner-accepted')) {
    console.error(`review gate: more than ${MAX_FIX_ROUNDS} fix rounds needs the owner decision card link (--owner-accepted <link>)`); return 1;
  }
  const rec = { code_review: 'pass', security_review: 'pass', code_rounds: code.length, security_rounds: sec.length,
    findings_fixed: [...code, ...sec].reduce((n, e) => n + e.findings, 0), base: mb, rounds: [...code, ...sec].map(({ kind, from, to, findings }) => ({ kind, from, to, findings })) };
  if (opt('--owner-accepted')) rec.owner_accepted = opt('--owner-accepted');
  write(c, sha, { ...rec, note: 'code review + security review passed' });
  return 0;
}

// The hook limit is 30 s. The check runs in a child and is refused before that, with a reason.
// NF_GATE_LIMIT_MS (self-test) can only shorten it.
const HOOK_MS = Math.min(25000, Math.max(1, parseInt(process.env.NF_GATE_LIMIT_MS, 10) || 25000));
const deny = (why) => fs.writeSync(1, JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } }));
// Exit 2 with the reason on stderr: Claude Code then does not read stdout, so a stray line there cannot turn a refusal into a pass.
const refuse = (why) => { deny(why); fs.writeSync(2, why); process.exitCode = 2; };

if (require.main === module) {
  const child = process.argv[2] === 'hook-check';
  if (process.argv.length > 2 && !child) {
    try { process.exit(cli(process.argv.slice(2))); } catch (e) { console.error(`review gate: ${e.message}`); process.exit(2); }
  }
  let buf = '';
  process.stdin.setEncoding('utf8').on('data', (d) => { buf += d; });
  process.stdin.on('end', () => {
    if (!child) {
      let cmd; try { cmd = JSON.parse(buf).tool_input.command; } catch { /* refused below */ }
      if (typeof cmd !== 'string') return refuse('Review gate: the check could not read this call, so it did not run. Try once more; if it comes again, the gate or Claude Code is broken.');
      if (!CALLS.test(cmd)) return; // most commands: no second process
      const r = spawnSync(process.execPath, [__filename, 'hook-check'], { input: buf, timeout: HOOK_MS, killSignal: 'SIGKILL', maxBuffer: 1 << 24, stdio: ['pipe', 'pipe', 'ignore'] });
      if (r.error || r.status !== 0) refuse(PLAIN('the check of this command did not finish'));
      else if (r.stdout && r.stdout.length) { let why; try { why = JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason; } catch { why = PLAIN('the check of this command gave no clear answer'); } refuse(why); }
      return;
    }
    const why = verdict(JSON.parse(buf || '{}')); // a crash ends this child with an error, and the parent refuses the command
    if (why) deny(why);
  });
}
module.exports = { verdict, analyze };
