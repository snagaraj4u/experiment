// Tier 3: real work, in the background.
// Starts a Claude Code (or Codex) terminal session — or runs one of your skills — streams its
// progress to the "terminal tabs" of both front doors, and saves the result to Reports/.
//
// Worker order: the engine you chose (claude / codex) if its CLI is installed,
// then the other CLI, then Claude Opus 5.5 over the API with web search.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { localDate, localTime } from '../vault.js';
import { findCommand } from '../util.js';

export { findCommand };

let seq = 0;
const newId = () => `${Date.now().toString(36)}${(seq++).toString(36)}`;

export class JobManager extends EventEmitter {
  constructor({ cfg, vault, llm, spawnImpl = spawn }) {
    super();
    this.cfg = cfg; this.vault = vault; this.llm = llm; this.spawnImpl = spawnImpl;
    this.jobs = new Map();
    this.queue = [];
    this.indexFile = path.join(vault.root, '.jarvis', 'jobs.json');
    this.restore();
  }

  workers() {
    return {
      claude: findCommand(this.cfg.tier3.claudeCommand),
      codex: findCommand(this.cfg.tier3.codexCommand),
      api: this.llm.hasApi ?? this.llm.available,
    };
  }

  // Which worker will run a job for this engine choice.
  pickWorker(engine = this.cfg.engine) {
    const w = this.workers();
    const order = engine === 'codex' ? ['codex', 'claude', 'api'] : ['claude', 'codex', 'api'];
    return order.find((k) => w[k]) || null;
  }

  list() {
    return [...this.jobs.values()].sort((a, b) => b.createdAt - a.createdAt).map(summary);
  }
  get(id) { return this.jobs.get(id); }

  start({ text, skill = null, source = 'hud', engine = this.cfg.engine, title }) {
    const sk = skill ? this.vault.skills().find((s) => s.id === skill) : null;
    const job = {
      id: newId(),
      title: title || (sk ? sk.name : shorten(String(text).split(/(?<=[.?!])\s/)[0], 56)),
      request: text,
      skill: sk?.id || null,
      engine: sk?.engine || engine,
      source,
      status: 'queued',
      createdAt: Date.now(),
      startedAt: null, endedAt: null,
      worker: null, report: null, error: null, summary: null, costUsd: null,
      log: [],
    };
    this.jobs.set(job.id, job);
    this.queue.push({ job, skill: sk });
    this.emitJob(job);
    this.pump();
    return job;
  }

  cancel(id) {
    const job = this.jobs.get(id);
    if (!job) return false;
    if (job.status === 'queued') {
      this.queue = this.queue.filter((q) => q.job.id !== id);
      this.finish(job, { status: 'cancelled' });
      return true;
    }
    if (job.status !== 'running') return false;
    job._cancelled = true;
    job._child?.kill('SIGTERM');
    job._abort?.abort();
    return true;
  }

  pump() {
    const running = [...this.jobs.values()].filter((j) => j.status === 'running').length;
    if (running >= this.cfg.tier3.maxConcurrent || !this.queue.length) return;
    const { job, skill } = this.queue.shift();
    this.run(job, skill).catch((e) => this.finish(job, { status: 'failed', error: e.message }));
    this.pump();
  }

  log(job, line, kind = 'out') {
    const entry = { t: Date.now(), kind, line: String(line).replace(/\s+$/, '') };
    if (!entry.line) return;
    job.log.push(entry);
    if (job.log.length > 2000) job.log.splice(0, job.log.length - 2000);
    this.emit('log', { id: job.id, ...entry });
  }

  buildPrompt(job, skill) {
    const vaultPath = this.vault.root;
    const today = localDate();
    const task = skill
      ? skill.prompt.replaceAll('{{input}}', job.request || '(no extra input)').replaceAll('{{date}}', today).replaceAll('{{vault}}', vaultPath)
      : job.request;
    return `${task}

---
How to work (from ${this.cfg.name}, the user's assistant):
- Today is ${today}. The user's notes are a markdown vault at: ${vaultPath}
  Useful files: Memory/Profile.md (who they are), Memory/Priorities.md, Tasks.md, Daily/${today}.md, Reports/.
- Work on your own; the user is not watching. Do not ask questions — make sensible assumptions and list them.
- Do not change files in the vault except new files under Reports/ (the report itself is saved for you).
- Finish with the complete result as markdown in your final message: a one-paragraph summary first, then the details, then sources (links) if you used any.`;
  }

  async run(job, skill) {
    const worker = this.pickWorker(job.engine);
    job.status = 'running';
    job.startedAt = Date.now();
    job.worker = worker;
    this.emitJob(job);
    if (!worker) {
      return this.finish(job, { status: 'failed', error: 'No worker available. Install Claude Code ("npm i -g @anthropic-ai/claude-code") or add an Anthropic API key with "npm run setup".' });
    }
    this.log(job, `▶ ${job.title}`, 'sys');
    this.log(job, `worker: ${worker === 'api' ? `${this.cfg.models.deep} via API` : `${worker} CLI`}${skill ? ` · skill: ${skill.id}` : ''}`, 'sys');
    const prompt = this.buildPrompt(job, skill);
    const timeoutMs = this.cfg.tier3.timeoutMinutes * 60e3;
    const timer = setTimeout(() => { job._timedOut = true; job._child?.kill('SIGTERM'); job._abort?.abort(); }, timeoutMs);
    try {
      const result = worker === 'claude' ? await this.runClaude(job, prompt, skill)
        : worker === 'codex' ? await this.runCodex(job, prompt)
          : await this.runApi(job, prompt);
      if (job._cancelled) return this.finish(job, { status: 'cancelled' });
      if (job._timedOut) return this.finish(job, { status: 'failed', error: `Timed out after ${this.cfg.tier3.timeoutMinutes} minutes.` });
      if (!result?.trim()) return this.finish(job, { status: 'failed', error: 'The worker finished without a result.' });
      const report = this.vault.saveReport(job.title, result, { request: job.request, skill: job.skill, worker, source: job.source });
      this.vault.addToDaily('Log', `${localTime()} report ready: [[${report.replace(/\.md$/, '')}]]`);
      this.finish(job, { status: 'done', report, summary: firstParagraph(result) });
    } catch (e) {
      if (job._cancelled) return this.finish(job, { status: 'cancelled' });
      this.finish(job, { status: 'failed', error: job._timedOut ? `Timed out after ${this.cfg.tier3.timeoutMinutes} minutes.` : e.message });
    } finally {
      clearTimeout(timer);
    }
  }

  // Claude Code in print mode, streaming JSON events so we can show each step.
  runClaude(job, prompt, skill) {
    const tools = [...new Set([...(this.cfg.tier3.allowedTools || []), ...(skill?.tools || [])])];
    const args = ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--add-dir', this.vault.root];
    if (tools.length) args.push('--allowedTools', tools.join(','));
    return new Promise((resolve, reject) => {
      const child = this.spawnImpl(this.workers().claude || this.cfg.tier3.claudeCommand, args, { cwd: this.vault.root, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
      job._child = child;
      let result = null; let lastText = ''; let buf = '';
      child.stdout.on('data', (chunk) => {
        buf += chunk;
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
          if (!line.trim()) continue;
          let ev; try { ev = JSON.parse(line); } catch { this.log(job, line); continue; }
          if (ev.type === 'assistant') {
            for (const b of ev.message?.content || []) {
              if (b.type === 'text' && b.text.trim()) { lastText = b.text; this.log(job, b.text); }
              if (b.type === 'tool_use') this.log(job, `⚙ ${b.name} ${describeTool(b.input)}`, 'tool');
            }
          } else if (ev.type === 'result') {
            result = ev.result ?? lastText;
            if (typeof ev.total_cost_usd === 'number') job.costUsd = ev.total_cost_usd;
            if (ev.is_error) this.log(job, `error: ${ev.result || ev.subtype}`, 'err');
          } else if (ev.type === 'system' && ev.subtype === 'init') {
            this.log(job, `session ${String(ev.session_id || '').slice(0, 8)} · model ${ev.model || '?'}`, 'sys');
          }
        }
      });
      child.stderr.on('data', (d) => this.log(job, d.toString(), 'err'));
      child.on('error', reject);
      child.on('close', (code) => {
        if (result !== null && code === 0) resolve(result);
        else if (job._cancelled || job._timedOut) resolve('');
        else reject(new Error(`Claude Code exited with code ${code}`));
      });
    });
  }

  // Codex CLI: `codex exec` runs non-interactively; the last message is written to a file.
  runCodex(job, prompt) {
    const out = path.join(os.tmpdir(), `jarvis-codex-${job.id}.md`);
    const args = ['exec', '--skip-git-repo-check', '--sandbox', 'workspace-write', '--output-last-message', out, prompt];
    return new Promise((resolve, reject) => {
      const child = this.spawnImpl(this.workers().codex || this.cfg.tier3.codexCommand, args, { cwd: this.vault.root, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
      job._child = child;
      let tail = '';
      const onData = (kind) => (d) => { const s = d.toString(); tail = (tail + s).slice(-20000); s.split('\n').forEach((l) => this.log(job, l, kind)); };
      child.stdout.on('data', onData('out'));
      child.stderr.on('data', onData('out')); // codex prints progress on stderr
      child.on('error', reject);
      child.on('close', (code) => {
        let result = '';
        try { result = fs.readFileSync(out, 'utf8'); fs.rmSync(out, { force: true }); } catch { /* none */ }
        if (code === 0) resolve(result || tail);
        else if (job._cancelled || job._timedOut) resolve('');
        else reject(new Error(`Codex exited with code ${code}`));
      });
    });
  }

  async runApi(job, prompt) {
    job._abort = new AbortController();
    let pending = '';
    const flush = () => { if (pending.trim()) this.log(job, pending); pending = ''; };
    const text = await this.llm.deep({
      system: `You are ${this.cfg.name}'s research worker. You cannot read the user's files in this mode; rely on the request and the web.`,
      prompt: `${prompt}\n\nWhat the user's notes say about them:\n${this.vault.context({ maxChars: 3000 })}`,
      signal: job._abort.signal,
      onStatus: (s) => { flush(); this.log(job, s, 'tool'); },
      onText: (d) => { pending += d; if (pending.includes('\n')) { const i = pending.lastIndexOf('\n'); this.log(job, pending.slice(0, i)); pending = pending.slice(i + 1); } },
    });
    flush();
    return text;
  }

  finish(job, patch) {
    Object.assign(job, patch, { endedAt: Date.now() });
    delete job._child; delete job._abort;
    this.log(job, patch.status === 'done' ? `✔ saved ${job.report}` : `■ ${patch.status}${patch.error ? `: ${patch.error}` : ''}`, patch.status === 'done' ? 'sys' : 'err');
    this.emitJob(job);
    this.emit('finished', summary(job));
    this.persist();
    this.pump();
  }

  emitJob(job) { this.emit('job', summary(job)); }

  persist() {
    try {
      fs.mkdirSync(path.dirname(this.indexFile), { recursive: true });
      const keep = [...this.jobs.values()].filter((j) => !['running', 'queued'].includes(j.status))
        .sort((a, b) => b.createdAt - a.createdAt).slice(0, 50).map((j) => ({ ...summary(j), log: j.log.slice(-200) }));
      fs.writeFileSync(this.indexFile, JSON.stringify(keep));
    } catch { /* not critical */ }
  }
  restore() {
    try {
      for (const j of JSON.parse(fs.readFileSync(this.indexFile, 'utf8'))) this.jobs.set(j.id, j);
    } catch { /* first run */ }
  }
}

function summary(j) {
  const { log, _child, _abort, _cancelled, _timedOut, ...rest } = j;
  return { ...rest, logLines: log?.length || 0 };
}
function shorten(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s || 'Background job'; }
function describeTool(input = {}) {
  const v = input.query || input.url || input.file_path || input.pattern || input.path || input.command || input.description || '';
  return shorten(v, 90);
}
export function firstParagraph(md) {
  const para = md.replace(/^---[\s\S]*?---/, '').split(/\n\s*\n/).map((p) => p.trim())
    .find((p) => p && !p.startsWith('#') && !p.startsWith('|') && !p.startsWith('```')) || '';
  return shorten(para.replace(/[*_`>#]/g, ''), 280);
}
