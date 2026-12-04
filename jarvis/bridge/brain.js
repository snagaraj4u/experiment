// THE BRIDGE's thinking part: one brain for both front doors.
// Every request — typed or spoken in the web HUD, or written in Notion's Ask Jarvis inbox — goes through ask().
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { route } from './router.js';
import { handleTier1 } from './tiers/tier1.js';
import { handleTier2 } from './tiers/tier2.js';
import { JobManager } from './tiers/tier3.js';
import { localDate, localTime } from './vault.js';

let reqSeq = 0;

export class Brain extends EventEmitter {
  constructor({ cfg, vault, llm, jobs, saveEngine }) {
    super();
    this.cfg = cfg; this.vault = vault; this.llm = llm;
    this.saveEngine = saveEngine || ((e) => { cfg.engine = e; });
    this.jobs = jobs || new JobManager({ cfg, vault, llm });
    this.jobs.on('job', (j) => this.emit('event', { type: 'job', job: j }));
    this.jobs.on('log', (l) => this.emit('event', { type: 'log', ...l }));
    this.jobs.on('finished', (j) => this.onJobFinished(j));
  }

  async ask({ text, source = 'hud' }) {
    const id = `r${Date.now().toString(36)}${(reqSeq++).toString(36)}`;
    const t0 = Date.now();
    const emit = (type, extra) => this.emit('event', { type, id, source, ...extra });
    text = String(text || '').trim().slice(0, 8000);
    emit('heard', { text });

    let r; let out; let ok = true;
    try {
      r = await route(text, { skills: this.vault.skills(), llm: this.llm });
      emit('route', { tier: r.tier, reason: r.reason, mode: r.mode });
      if (r.tier === 1) {
        out = handleTier1(r, { vault: this.vault, jobs: this.jobs, cfg: this.cfg, setEngine: (e) => this.saveEngine(e), packsDir: this.cfg.packsDir });
      } else if (r.tier === 2) {
        out = await handleTier2(r, { cfg: this.cfg, vault: this.vault, llm: this.llm, onText: (delta) => emit('delta', { delta }) });
      } else {
        const job = this.jobs.start({ text: r.text, skill: r.skill, source });
        const worker = this.jobs.pickWorker(job.engine);
        const where = { claude: 'a Claude Code terminal', codex: 'a Codex terminal', api: 'Claude Opus with web search' }[worker] || 'the background';
        out = worker
          ? { reply: `On it. I started "${job.title}" in ${where}. I'll tell you when the report is ready.`, speak: `On it. I'll tell you when it's ready.`, jobId: job.id }
          : { reply: `I can't run background work yet: no Claude Code, Codex, or API key found. Run "npm run setup".`, ok: false, jobId: job.id };
      }
      if (out.ok === false) ok = false;
    } catch (e) {
      ok = false;
      out = { reply: friendlyError(e) };
      r = r || { tier: 0, reason: 'error' };
    }

    if (out.web) r = { ...r, reason: `${r.reason} · web search` };
    const result = { id, source, text, tier: r.tier, reason: r.reason, mode: r.mode, ms: Date.now() - t0, ok, ...out };
    result.speak = result.speak || speakable(result.reply);
    emit('reply', { reply: result.reply, speak: result.speak, tier: r.tier, reason: r.reason, data: result.data, jobId: result.jobId, ms: result.ms, ok });
    if (out.changed) this.emit('event', { type: 'changed', what: out.changed });
    try {
      this.vault.logConversation({ source, user: text, reply: result.reply, tier: r.tier });
      this.vault.receipt({ source, tier: r.tier, reason: r.reason, engine: r.tier === 3 ? this.jobs.get(result.jobId)?.worker || this.cfg.engine : r.tier === 2 ? `${this.cfg.models.quick}${out.web ? ' + web' : ''}` : 'rules', ms: result.ms, ok, text });
    } catch { /* never fail a reply because logging failed */ }
    return result;
  }

  onJobFinished(j) {
    const ms = j.endedAt && j.startedAt ? j.endedAt - j.startedAt : null;
    const speak = j.status === 'done' ? `Your ${j.title} report is ready. ${j.summary || ''}`.trim()
      : j.status === 'failed' ? `The job ${j.title} failed. ${j.error || ''}` : `The job ${j.title} was stopped.`;
    this.emit('event', { type: 'finished', job: j, speak });
    this.emit('event', { type: 'changed', what: ['reports', 'jobs', 'today'] });
    try { this.vault.receipt({ source: j.source, tier: 3, reason: `job ${j.status}`, engine: j.worker, ms, ok: j.status === 'done', text: `↳ ${j.title}${j.report ? ` → ${j.report}` : ''}` }); } catch { /* ignore */ }
  }

  status() {
    return {
      name: this.cfg.name,
      engine: this.cfg.engine,
      workers: this.jobs.workers(),
      worker: this.jobs.pickWorker(),
      llm: this.llm.available,
      quickVia: this.llm.backend || null,
      models: this.cfg.models,
      vault: this.vault.root,
      today: localDate(),
      notion: this.notion ? this.notion.status() : { enabled: false, error: this.notionError || null },
    };
  }

  dashboard() {
    const v = this.vault;
    return {
      status: this.status(),
      priorities: v.priorities(),
      tasks: v.tasks(),
      facts: v.facts(),
      today: { path: v.ensureDaily(), text: v.read(v.dailyPath()) },
      jobs: this.jobs.list().slice(0, 20),
      receipts: v.receipts().slice(-30),
      reports: v.list('Reports').slice(0, 12).map((r) => ({ path: r.path, name: r.name, mtime: r.mtime, notionUrl: this.notion?.state.reports?.[r.path] || null })),
      skills: v.skills().map(({ prompt, ...s }) => s),
      conversation: v.recentConversation(12),
    };
  }

  // Runs skills listed in config "schedules" at their time (checked every 30 seconds).
  startScheduler(intervalMs = 30000) {
    const stateFile = path.join(this.vault.root, '.jarvis', 'schedule.json');
    let state = {};
    try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { /* first run */ }
    const tick = () => {
      const now = new Date();
      const hhmm = localTime(now);
      for (const s of this.cfg.schedules || []) {
        if (!s.skill || !s.at || hhmm < s.at) continue;
        if (!dayMatches(s.days, now.getDay())) continue;
        const key = `${s.skill}@${s.at}`;
        if (state[key] === localDate(now)) continue;
        state[key] = localDate(now);
        fs.mkdirSync(path.dirname(stateFile), { recursive: true });
        fs.writeFileSync(stateFile, JSON.stringify(state));
        this.jobs.start({ text: s.input || '', skill: s.skill, source: 'schedule' });
      }
    };
    this._sched = setInterval(tick, intervalMs);
    this._sched.unref?.();
    tick();
  }
  stop() { clearInterval(this._sched); }
}

export function dayMatches(days, dow) {
  if (!days || days === 'daily' || days === 'every day') return true;
  const names = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const spec = String(days).toLowerCase();
  if (spec === 'weekdays' || spec === 'mon-fri') return dow >= 1 && dow <= 5;
  if (spec === 'weekends') return dow === 0 || dow === 6;
  return spec.split(/[\s,]+/).some((d) => names.indexOf(d.slice(0, 3)) === dow);
}

// A shorter version of the reply for reading aloud.
export function speakable(text = '') {
  const plain = String(text).replace(/```[\s\S]*?```/g, ' (code on screen) ').replace(/https?:\/\/\S+/g, '').replace(/[*_#>`|]/g, '').replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim();
  if (plain.length <= 320) return plain;
  const cut = plain.slice(0, 320);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return (end > 120 ? cut.slice(0, end + 1) : cut + '…') + ' The rest is on screen.';
}

function friendlyError(e) {
  const status = e?.status;
  if (status === 401) return 'My Anthropic API key was rejected. Run "npm run setup" to add a valid one.';
  if (status === 429) return 'Claude is rate-limiting me right now. Try again in a minute.';
  if (status === 529 || status === 503) return 'Claude is overloaded right now. Try again shortly.';
  if (e?.name === 'APIConnectionError' || /fetch failed|ENOTFOUND|ECONNREFUSED/.test(String(e?.message))) return "I can't reach Claude right now. Check your internet connection.";
  return `Something went wrong: ${e?.message || e}`;
}
