// THE VAULT: shared memory. Plain markdown files on your computer — the working copy every tier
// reads. When Notion is connected, it is mirrored to your Notion "second brain" (see notion-sync.js):
// the vault announces each change with a 'change' event, and Notion edits flow back in.
//
//   Memory/Profile.md      who you are, how you like answers
//   Memory/Priorities.md   your current priorities (Tier 1 answers "what are my priorities?")
//   Tasks.md               a checklist: "- [ ] thing"
//   Daily/YYYY-MM-DD.md    one note per day: log, captured notes, what Jarvis did
//   Reports/               everything Tier 3 produces
//   Conversations/         what you said and what Jarvis answered, per day
//   Receipts/              one line per request: tier, engine, time taken, outcome
//   Skills/                reusable jobs, one markdown file each
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';

const FOLDERS = ['Memory', 'Daily', 'Reports', 'Conversations', 'Receipts', 'Skills'];

export function localDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function localTime(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}
export function slugify(s, max = 60) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max) || 'note';
}

// Minimal frontmatter reader: `key: value`, `key: [a, b]`, and `key:` followed by `- item` lines.
export function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { data: {}, body: text };
  const data = {};
  let listKey = null;
  for (const raw of m[1].split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && listKey) { data[listKey].push(unquote(item[1])); continue; }
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const [, key, value] = kv;
    if (value === '') { data[key] = []; listKey = key; continue; }
    listKey = null;
    if (/^\[.*\]$/.test(value)) data[key] = value.slice(1, -1).split(',').map((s) => unquote(s.trim())).filter(Boolean);
    else if (value === 'true' || value === 'false') data[key] = value === 'true';
    else data[key] = unquote(value);
  }
  return { data, body: text.slice(m[0].length) };
}
function unquote(s) { return s.replace(/^["'](.*)["']$/, '$1'); }

export class Vault extends EventEmitter {
  constructor(root, { templateDir } = {}) {
    super();
    this.root = path.resolve(root);
    this.templateDir = templateDir;
  }

  // Create the folders; on first run, copy the starter vault in (never overwrites your files).
  ensure() {
    const fresh = !fs.existsSync(this.root) || fs.readdirSync(this.root).length === 0;
    fs.mkdirSync(this.root, { recursive: true });
    if (fresh && this.templateDir && fs.existsSync(this.templateDir)) {
      fs.cpSync(this.templateDir, this.root, { recursive: true, force: false, errorOnExist: false });
    }
    for (const f of FOLDERS) fs.mkdirSync(path.join(this.root, f), { recursive: true });
    if (!fs.existsSync(this.abs('Tasks.md'))) this.write('Tasks.md', '# Tasks\n\n');
    if (!fs.existsSync(this.abs('Memory/Priorities.md'))) this.write('Memory/Priorities.md', '# Priorities\n\n');
    return this;
  }

  // Resolve a vault-relative path, refusing anything that escapes the vault.
  abs(rel) {
    const p = path.resolve(this.root, String(rel).replace(/^[/\\]+/, ''));
    if (p !== this.root && !p.startsWith(this.root + path.sep)) throw new Error(`Path outside the vault: ${rel}`);
    return p;
  }
  rel(absPath) { return path.relative(this.root, absPath).split(path.sep).join('/'); }
  exists(rel) { try { return fs.existsSync(this.abs(rel)); } catch { return false; } }
  read(rel, fallback = '') { try { return fs.readFileSync(this.abs(rel), 'utf8'); } catch { return fallback; } }
  write(rel, text) {
    const p = this.abs(rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
    return rel;
  }
  append(rel, text) {
    const p = this.abs(rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.appendFileSync(p, text);
    return rel;
  }

  // All markdown files under a folder, newest first.
  list(dir = '', { recursive = true } = {}) {
    const start = this.abs(dir);
    if (!fs.existsSync(start)) return [];
    const out = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.name.startsWith('.')) continue;
        const full = path.join(d, e.name);
        if (e.isDirectory()) { if (recursive) walk(full); }
        else if (e.name.endsWith('.md')) out.push({ path: this.rel(full), name: e.name.replace(/\.md$/, ''), mtime: fs.statSync(full).mtimeMs });
      }
    };
    walk(start);
    return out.sort((a, b) => b.mtime - a.mtime);
  }

  // ---- Daily notes -------------------------------------------------------
  dailyPath(date = localDate()) { return `Daily/${date}.md`; }
  ensureDaily(date = localDate()) {
    const rel = this.dailyPath(date);
    if (!this.exists(rel)) {
      const d = new Date(`${date}T12:00:00`);
      const weekday = d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
      this.write(rel, `# ${weekday}\n\n## Focus\n\n## Notes\n\n## Log\n`);
    }
    return rel;
  }
  // Add a line under a "## Section" heading of today's note (creating the heading if needed).
  addToDaily(section, line, date = localDate()) {
    const rel = this.ensureDaily(date);
    const text = this.read(rel);
    const heading = `## ${section}`;
    const idx = text.indexOf(`\n${heading}\n`) >= 0 ? text.indexOf(`\n${heading}\n`) + 1 : text.startsWith(`${heading}\n`) ? 0 : -1;
    if (idx < 0) { this.write(rel, text.replace(/\s*$/, '\n') + `\n${heading}\n- ${line}\n`); this.emit('change', { kind: 'daily', date, section, line }); return rel; }
    const after = idx + heading.length + 1;
    const nextHeading = text.indexOf('\n## ', after);
    const end = nextHeading < 0 ? text.length : nextHeading + 1;
    const block = text.slice(after, end).replace(/\s*$/, '');
    const updated = text.slice(0, after) + (block ? block + '\n' : '') + `- ${line}\n` + (nextHeading < 0 ? '' : '\n' + text.slice(end));
    this.write(rel, updated);
    this.emit('change', { kind: 'daily', date, section, line });
    return rel;
  }

  // ---- Priorities and tasks ---------------------------------------------
  priorities() {
    return this.read('Memory/Priorities.md')
      .split(/\r?\n/)
      .map((l) => /^\s*(?:[-*]|\d+[.)])\s+(?:\[[ x]\]\s+)?(.+)$/.exec(l)?.[1]?.trim())
      .filter(Boolean);
  }
  setPriorities(items, { silent = false } = {}) {
    this.write('Memory/Priorities.md', `# Priorities\n\n${items.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n`);
    if (!silent) this.emit('change', { kind: 'priorities', items });
  }
  tasks() {
    return this.read('Tasks.md').split(/\r?\n/).map((l, line) => {
      const m = /^\s*[-*]\s+\[( |x|X)\]\s+(.+)$/.exec(l);
      return m ? { line, done: m[1] !== ' ', text: m[2].trim() } : null;
    }).filter(Boolean);
  }
  addTask(text) {
    const cur = this.read('Tasks.md', '# Tasks\n\n');
    this.write('Tasks.md', cur.replace(/\s*$/, '\n') + `- [ ] ${text.trim()}\n`);
    this.emit('change', { kind: 'task_added', text: text.trim() });
  }
  // Rewrite Tasks.md from another source of truth (Notion). Does not announce a change.
  writeTasksMirror(tasks) {
    const lines = tasks.map((t) => `- [${t.done ? 'x' : ' '}] ${t.text}${t.done && t.completed ? ` ✅ ${t.completed}` : ''}`);
    this.write('Tasks.md', `# Tasks\n\n${lines.join('\n')}${lines.length ? '\n' : ''}`);
  }
  // Tick off the first open task whose text contains the words given. Returns the task or null.
  completeTask(query) {
    const q = query.toLowerCase().trim();
    const open = this.tasks().filter((t) => !t.done);
    const hit = open.find((t) => t.text.toLowerCase() === q) || open.find((t) => t.text.toLowerCase().includes(q))
      || open.find((t) => q.split(/\s+/).filter((w) => w.length > 2).every((w) => t.text.toLowerCase().includes(w)));
    if (!hit) return null;
    const lines = this.read('Tasks.md').split('\n');
    lines[hit.line] = lines[hit.line].replace('[ ]', '[x]') + ` ✅ ${localDate()}`;
    this.write('Tasks.md', lines.join('\n'));
    this.emit('change', { kind: 'task_completed', text: hit.text });
    return hit;
  }

  // ---- Facts you asked Jarvis to remember ---------------------------------
  facts() {
    return this.read('Memory/Facts.md').split(/\r?\n/)
      .map((l) => /^\s*[-*]\s+(.+?)\s*$/.exec(l)?.[1]).filter(Boolean)
      .map((l) => { const m = /^(.*?)\s+_\((\d{4}-\d{2}-\d{2})\)_$/.exec(l); return m ? { text: m[1], added: m[2] } : { text: l, added: null }; });
  }
  addFact(text) {
    const t = String(text).trim().replace(/\.$/, '');
    if (!t) return null;
    if (this.facts().some((f) => f.text.toLowerCase() === t.toLowerCase())) return { text: t, duplicate: true };
    const cur = this.read('Memory/Facts.md', FACTS_HEADER);
    this.write('Memory/Facts.md', cur.replace(/\s*$/, '\n') + `- ${t} _(${localDate()})_\n`);
    this.emit('change', { kind: 'fact_added', text: t });
    return { text: t, added: localDate() };
  }
  // Forget every fact that contains the words given. Returns the facts removed.
  removeFact(query) {
    const words = String(query).toLowerCase().split(/\W+/).filter((w) => w.length > 2 && !STOP.has(w));
    const q = String(query).toLowerCase().trim();
    const all = this.facts();
    const gone = all.filter((f) => f.text.toLowerCase().includes(q) || (words.length && words.every((w) => f.text.toLowerCase().includes(w))));
    if (!gone.length) return [];
    this.writeFactsMirror(all.filter((f) => !gone.includes(f)));
    for (const f of gone) this.emit('change', { kind: 'fact_removed', text: f.text });
    return gone;
  }
  // Rewrite Facts.md from another source of truth (Notion). Does not announce a change.
  writeFactsMirror(facts) {
    this.write('Memory/Facts.md', FACTS_HEADER + facts.map((f) => `- ${f.text}${f.added ? ` _(${f.added})_` : ''}\n`).join(''));
  }

  // ---- Memory of what happened ------------------------------------------
  logConversation({ source, user, reply, tier }) {
    const rel = `Conversations/${localDate()}.md`;
    if (!this.exists(rel)) this.write(rel, `# Conversations ${localDate()}\n`);
    const quote = (s) => String(s || '').trim().split('\n').map((l) => `> ${l}`).join('\n');
    this.append(rel, `\n### ${localTime()} · ${source} · tier ${tier}\n**You:** ${String(user).trim()}\n\n**Jarvis:**\n${quote(reply)}\n`);
  }
  // The last few exchanges, so Tier 2 can follow up on what you just asked.
  recentConversation(max = 4) {
    const text = this.read(`Conversations/${localDate()}.md`);
    const parts = text.split(/\n### /).slice(1).slice(-max);
    return parts.map((p) => {
      const user = /\*\*You:\*\* ([\s\S]*?)\n\n\*\*Jarvis:\*\*/.exec(p)?.[1] || '';
      const reply = (/\*\*Jarvis:\*\*\n([\s\S]*)$/.exec(p)?.[1] || '').split('\n').map((l) => l.replace(/^> ?/, '')).join('\n').trim();
      return { user, reply };
    }).filter((x) => x.user);
  }
  receipt(r) {
    const rel = `Receipts/${localDate()}.md`;
    if (!this.exists(rel)) this.write(rel, `# Receipts ${localDate()}\n\n| time | from | tier | route | engine | ms | ok | request |\n|---|---|---|---|---|---|---|---|\n`);
    const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').slice(0, 120);
    this.emit('change', { kind: 'receipt', r: { ...r, at: new Date().toISOString() } });
    this.append(rel, `| ${localTime()} | ${cell(r.source)} | ${r.tier} | ${cell(r.reason)} | ${cell(r.engine)} | ${r.ms ?? ''} | ${r.ok ? '✅' : '❌'} | ${cell(r.text)} |\n`);
  }
  receipts(date = localDate()) {
    return this.read(`Receipts/${date}.md`).split('\n').filter((l) => /^\| \d\d:\d\d/.test(l)).map((l) => {
      const c = l.split(/(?<!\\)\|/).slice(1, -1).map((s) => s.trim().replace(/\\\|/g, '|'));
      return { time: c[0], source: c[1], tier: Number(c[2]), reason: c[3], engine: c[4], ms: Number(c[5]) || null, ok: c[6] === '✅', text: c[7] };
    });
  }
  saveReport(title, body, meta = {}) {
    let rel = `Reports/${localDate()}-${slugify(title)}.md`;
    for (let i = 2; this.exists(rel); i++) rel = `Reports/${localDate()}-${slugify(title)}-${i}.md`;
    const fm = Object.entries({ title, created: new Date().toISOString(), ...meta })
      .map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n');
    this.write(rel, `---\n${fm}\n---\n\n${body.trim()}\n`);
    this.emit('change', { kind: 'report', path: rel, title, body, meta });
    return rel;
  }

  // ---- Search ------------------------------------------------------------
  // Plain keyword search across the vault. Scores files by how often the words appear.
  search(query, { limit = 6, skip = ['Receipts/'] } = {}) {
    const words = String(query).toLowerCase().split(/\W+/).filter((w) => w.length > 2 && !STOP.has(w));
    if (!words.length) return [];
    const results = [];
    for (const f of this.list('')) {
      if (skip.some((s) => f.path.startsWith(s))) continue;
      const text = this.read(f.path);
      const lower = text.toLowerCase();
      let score = 0;
      for (const w of words) { let i = -1; while ((i = lower.indexOf(w, i + 1)) >= 0) score++; }
      if (f.name.toLowerCase().includes(words[0])) score += 5;
      if (!score) continue;
      const at = Math.max(0, lower.indexOf(words.find((w) => lower.includes(w))) - 80);
      results.push({ path: f.path, score, snippet: text.slice(at, at + 240).replace(/\s+/g, ' ').trim() });
    }
    return results.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  // ---- Skills ------------------------------------------------------------
  skills() {
    return this.list('Skills', { recursive: false }).map((f) => {
      const { data, body } = parseFrontmatter(this.read(f.path));
      return {
        id: f.name,
        name: data.name || f.name,
        description: data.description || '',
        triggers: Array.isArray(data.triggers) ? data.triggers : data.triggers ? [data.triggers] : [],
        tier: Number(data.tier || 3),
        engine: data.engine || null,
        tools: Array.isArray(data.tools) ? data.tools : null,
        prompt: body.trim(),
        path: f.path,
      };
    });
  }

  // Everything Tier 2 needs to sound like it knows you, kept short.
  context({ maxChars = 6000 } = {}) {
    const profile = this.read('Memory/Profile.md').trim();
    const pri = this.priorities();
    const open = this.tasks().filter((t) => !t.done).slice(0, 15).map((t) => `- ${t.text}`);
    const facts = this.facts().slice(-40).map((f) => `- ${f.text}`);
    const today = this.read(this.dailyPath()).trim();
    const parts = [
      profile && `<profile>\n${profile}\n</profile>`,
      facts.length && `<things_you_asked_me_to_remember>\n${facts.join('\n')}\n</things_you_asked_me_to_remember>`,
      pri.length && `<priorities>\n${pri.map((p, i) => `${i + 1}. ${p}`).join('\n')}\n</priorities>`,
      open.length && `<open_tasks>\n${open.join('\n')}\n</open_tasks>`,
      today && `<today_note>\n${today}\n</today_note>`,
    ].filter(Boolean).join('\n\n');
    return parts.length > maxChars ? parts.slice(0, maxChars) + '\n…' : parts;
  }
}

const FACTS_HEADER = '# Facts\n\n<!-- Things you asked Jarvis to remember. Say "remember that …", "what do you know about me?", "forget …". -->\n';

const STOP = new Set('the and for are but not you your with what when where which who how why this that from have has was were will would can could should about into over than then them they there their our out all any did does doing done get got just like make more most much need some such very want also me my is it of on in to a an be or at by as so if do up'.split(' '));
