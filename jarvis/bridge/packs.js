// Skill packs: folders of extra skills in skill-packs/ that you can copy into your vault.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.js';
import { parseFrontmatter } from './vault.js';

export const PACKS_DIR = path.join(ROOT, 'skill-packs');

export function listPacks(dir = PACKS_DIR) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => {
    const files = fs.readdirSync(path.join(dir, e.name)).filter((f) => f.endsWith('.md') && f !== 'README.md');
    const readme = path.join(dir, e.name, 'README.md');
    const about = fs.existsSync(readme) ? fs.readFileSync(readme, 'utf8').split('\n').filter((l) => l.trim() && !l.startsWith('#'))[0] || '' : '';
    const skills = files.map((f) => parseFrontmatter(fs.readFileSync(path.join(dir, e.name, f), 'utf8')).data.name || f.replace(/\.md$/, ''));
    return { name: e.name, about, skills, files };
  }).filter((p) => p.files.length);
}

// "qa" finds "qa-leadership"; "small business" finds "small-business".
export function findPack(name, dir = PACKS_DIR) {
  const want = String(name || '').toLowerCase().trim().replace(/\s+/g, '-').replace(/-?(?:skill-)?pack$/, '');
  const packs = listPacks(dir);
  return packs.find((p) => p.name === want) || packs.find((p) => p.name.startsWith(want)) || packs.find((p) => p.name.includes(want)) || null;
}

// Copies a pack's skills into the vault's Skills folder. Never overwrites a skill you already have.
export function addPack(vault, name, dir = PACKS_DIR) {
  const pack = findPack(name, dir);
  if (!pack) return null;
  const added = []; const skipped = [];
  for (const f of pack.files) {
    const rel = `Skills/${f}`;
    if (vault.exists(rel)) { skipped.push(f.replace(/\.md$/, '')); continue; }
    vault.write(rel, fs.readFileSync(path.join(dir, pack.name, f), 'utf8'));
    added.push(f.replace(/\.md$/, ''));
  }
  return { pack: pack.name, added, skipped };
}
