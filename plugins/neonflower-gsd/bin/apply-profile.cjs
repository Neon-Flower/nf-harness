#!/usr/bin/env node
'use strict';
// Merge a neonflower profile into <project>/.planning/config.json without removing anything:
// arrays under agent_skills are unioned, objects are merged, existing scalars are kept unless --force.
// Usage: apply-profile.cjs <profile.json> <project dir> [--force] [--dry-run]
const fs = require('fs'); const path = require('path');
const [profPath, proj] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const force = process.argv.includes('--force'); const dry = process.argv.includes('--dry-run');
if (!profPath || !proj) { console.error('usage: apply-profile.cjs <profile.json> <project dir> [--force] [--dry-run]'); process.exit(2); }
const cfgPath = path.join(proj, '.planning', 'config.json');
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')); const prof = JSON.parse(fs.readFileSync(profPath, 'utf8'));
const changes = [];
function merge(dst, src, at) {
  for (const [k, v] of Object.entries(src)) {
    const key = at ? at + '.' + k : k;
    if (Array.isArray(v)) { const cur = Array.isArray(dst[k]) ? dst[k] : []; const add = v.filter(x => !cur.includes(x)); if (add.length) { dst[k] = cur.concat(add); changes.push(key + ' += ' + add.join(', ')); } }
    else if (v && typeof v === 'object') { if (!dst[k] || typeof dst[k] !== 'object') dst[k] = {}; merge(dst[k], v, key); }
    else if (!(k in dst) || (force && dst[k] !== v)) { changes.push(key + ' = ' + JSON.stringify(v) + (k in dst ? ' (was ' + JSON.stringify(dst[k]) + ')' : '')); dst[k] = v; }
  }
}
merge(cfg, prof, '');
console.log(changes.length ? changes.join('\n') : 'no changes');
if (!dry && changes.length) { fs.writeFileSync(cfgPath + '.tmp', JSON.stringify(cfg, null, 2) + '\n'); fs.renameSync(cfgPath + '.tmp', cfgPath); }
