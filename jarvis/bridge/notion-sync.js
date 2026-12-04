// Notion as your second brain, and as a front door.
//
// On first start, Jarvis builds this inside the Notion page you shared with it:
//   👤 Profile            a page you edit in Notion; Jarvis reads it before every answer
//   🎯 Priorities         one row per priority, ordered by Rank
//   ✅ Tasks              tick Done in Notion or say "done: …" to Jarvis; both stay in step
//   🧠 Memory             facts you asked Jarvis to remember ("remember that …"); add or delete rows in Notion too
//   📅 Daily Notes        one page per day; Jarvis appends notes and its log
//   📄 Reports            every Tier 3 report, as a full Notion page
//   🧾 Receipts           one row per request: tier, engine, time taken
//   💬 Ask Jarvis         the Notion front door: type a request, tick Send, the reply appears in the row
//
// Who owns what: Notion owns Profile, Priorities, Tasks and Memory (edit them there; Jarvis mirrors them
// into the local vault every poll). Jarvis owns Daily Notes, Reports and Receipts (it writes them).
import fs from 'node:fs';
import path from 'node:path';
import { NotionClient, prop, titleOf, plain, mdToBlocks, blocksToMd, pageIdFrom } from './notion.js';
import { localDate, localTime } from './vault.js';

const SCHEMAS = {
  tasks: { title: 'Tasks', emoji: '✅', properties: { Task: { title: {} }, Done: { checkbox: {} }, Completed: { date: {} } } },
  memory: { title: 'Memory', emoji: '🧠', properties: { Fact: { title: {} }, Added: { date: {} } } },
  priorities: { title: 'Priorities', emoji: '🎯', properties: { Priority: { title: {} }, Rank: { number: {} } } },
  daily: { title: 'Daily Notes', emoji: '📅', properties: { Day: { title: {} }, Date: { date: {} } } },
  reports: { title: 'Reports', emoji: '📄', properties: { Report: { title: {} }, Created: { date: {} }, Skill: { rich_text: {} }, Worker: { select: {} }, Request: { rich_text: {} } } },
  receipts: { title: 'Receipts', emoji: '🧾', properties: { Request: { title: {} }, Time: { date: {} }, Tier: { select: {} }, Route: { rich_text: {} }, Engine: { rich_text: {} }, Ms: { number: {} }, OK: { checkbox: {} }, From: { select: {} } } },
  inbox: {
    title: 'Ask Jarvis', emoji: '💬',
    properties: {
      Request: { title: {} }, Send: { checkbox: {} },
      Status: { select: { options: [{ name: 'Working', color: 'yellow' }, { name: 'Done', color: 'green' }, { name: 'Failed', color: 'red' }] } },
      Tier: { select: {} }, Reply: { rich_text: {} }, Report: { url: {} },
    },
  },
};

export class NotionSync {
  constructor({ cfg, vault, brain, client }) {
    this.cfg = cfg; this.vault = vault; this.brain = brain;
    const n = cfg.notion;
    this.parent = pageIdFrom(n.parentPage);
    this.client = client || new NotionClient({ token: n.token || process.env.NOTION_TOKEN, version: n.apiVersion, baseUrl: n.baseUrl });
    this.stateFile = path.join(vault.root, '.jarvis', 'notion.json');
    this.state = this.load();
    this.chain = Promise.resolve();
    this.info = { enabled: true, ok: false, error: null, lastSync: null, home: this.state.home || null };
    this.pendingJobs = new Map(); // jobId → inbox row id
    this.pendingPushes = 0;
    this.retry = [];   // local changes that couldn't reach Notion yet; replayed on the next good poll
    this.ready = false;
    this.onChange = (ev) => {
      this.pendingPushes++;
      this.enqueue(async () => {
        if (!this.ready) { this.retry.push(ev); return; }
        try { await this.push(ev); } catch (e) { this.retry.push(ev); throw e; }
      }).finally(() => { this.pendingPushes--; });
    };
    this.onBrain = (ev) => { if (ev.type === 'finished' && this.pendingJobs.has(ev.job.id)) this.enqueue(() => this.finishInboxJob(ev.job)); };
  }

  load() { try { return JSON.parse(fs.readFileSync(this.stateFile, 'utf8')); } catch { return { dbs: {}, daily: {}, taskIds: {}, reports: {} }; } }
  save() { fs.mkdirSync(path.dirname(this.stateFile), { recursive: true }); fs.writeFileSync(this.stateFile, JSON.stringify(this.state, null, 1)); }

  // Every Notion call goes through one queue, so a push and a pull never overlap.
  enqueue(fn) {
    const run = this.chain.then(fn).catch((e) => this.fail(e));
    this.chain = run;
    return run;
  }
  fail(e) {
    this.info.ok = false;
    this.info.error = e.status === 401 ? 'Notion rejected the token. Run "npm run setup" again.'
      : e.status === 404 || e.code === 'object_not_found' ? 'Notion can\'t see your Jarvis page. In Notion: open the page → ••• → Connections → add your Jarvis integration.'
        : e.message;
    this.brain?.emit('event', { type: 'changed', what: ['status'] });
  }

  async start({ pollSeconds = this.cfg.notion.pollSeconds } = {}) {
    if (!this.parent) { this.fail(new Error('No Notion page set. Run "npm run setup" and paste the link to your Jarvis page.')); return this; }
    this.vault.on('change', this.onChange);
    this.brain?.on('event', this.onBrain);
    await this.enqueue(() => this.poll());
    if (pollSeconds > 0) { this.timer = setInterval(() => this.enqueue(() => this.poll()), pollSeconds * 1000); this.timer.unref?.(); }
    return this;
  }
  stop() { clearInterval(this.timer); this.vault.off('change', this.onChange); this.brain?.off('event', this.onBrain); return this.chain; }
  idle() { return this.chain; }

  status() { return { ...this.info, home: this.state.home || null, links: Object.fromEntries(Object.entries(this.state.dbs).map(([k, v]) => [k, v.url])) }; }

  // ---- First run: build the second brain, then copy the vault's current memory into it ----
  async bootstrap() {
    const page = await this.client.getPage(this.parent);
    this.state.home = page.url || this.state.home;
    if (this.state.parent && this.state.parent !== this.parent) this.state = { dbs: {}, daily: {}, taskIds: {}, reports: {}, home: page.url };
    this.state.parent = this.parent;
    for (const [key, s] of Object.entries(SCHEMAS)) {
      if (this.state.dbs[key]) continue;
      this.state.dbs[key] = await this.client.createDatabase(this.parent, s.title, s.emoji, s.properties);
      this.save();
      if (key === 'tasks') for (const t of this.vault.tasks()) await this.client.createRow(this.state.dbs.tasks, taskProps(t));
      if (key === 'memory') for (const f of this.vault.facts()) await this.client.createRow(this.state.dbs.memory, factProps(f));
      if (key === 'priorities') for (const [i, p] of this.vault.priorities().entries()) await this.client.createRow(this.state.dbs.priorities, { Priority: prop.title(p), Rank: prop.num(i + 1) });
      if (key === 'inbox') {
        await this.client.createRow(this.state.dbs.inbox, { Request: prop.title('Example: what are my priorities?  ← type your own request in a new row, then tick Send'), Status: prop.select('Done'), Reply: prop.rich('Replies appear here. Background work also fills in the Report link when it finishes.') });
      }
    }
    if (!this.state.profile) {
      const p = await this.client.createChildPage(this.parent, 'Profile', '👤', mdToBlocks(this.vault.read('Memory/Profile.md').replace(/^# Profile\s*/, '')));
      this.state.profile = { id: p.id, url: p.url };
    }
    this.ready = true;
    this.info.ok = true; this.info.error = null;
    this.save();
  }

  // ---- Every poll: pull what you edited in Notion, then answer the Ask Jarvis inbox ----
  async poll() {
    if (!this.ready) await this.bootstrap(); // first run, or retrying after a connection problem
    while (this.retry.length) { await this.push(this.retry[0]); this.retry.shift(); }
    const changed = [];
    if (await this.pullTasks()) changed.push('tasks');
    if (await this.pullPriorities()) changed.push('priorities');
    if (await this.pullFacts()) changed.push('facts');
    await this.pullProfile();
    await this.checkInbox();
    this.info.ok = true; this.info.error = null; this.info.lastSync = new Date().toISOString();
    if (changed.length) this.brain?.emit('event', { type: 'changed', what: changed });
  }

  async pullTasks() {
    const rows = await this.client.query(this.state.dbs.tasks, { sorts: [{ timestamp: 'created_time', direction: 'ascending' }] });
    const tasks = rows.map((r) => ({ id: r.id, text: titleOf(r), done: !!r.properties.Done?.checkbox, completed: r.properties.Completed?.date?.start?.slice(0, 10) || null })).filter((t) => t.text);
    this.state.taskIds = Object.fromEntries(tasks.map((t) => [t.text, t.id]));
    if (this.pendingPushes > 0) return false; // a local change is on its way to Notion; don't overwrite it
    const before = this.vault.read('Tasks.md');
    this.vault.writeTasksMirror(tasks);
    return before !== this.vault.read('Tasks.md');
  }

  async pullPriorities() {
    const rows = await this.client.query(this.state.dbs.priorities, { sorts: [{ property: 'Rank', direction: 'ascending' }] });
    this.state.priorityIds = rows.map((r) => r.id);
    const items = rows.map(titleOf).filter(Boolean);
    if (this.pendingPushes > 0) return false;
    if (JSON.stringify(items) === JSON.stringify(this.vault.priorities())) return false;
    this.vault.setPriorities(items, { silent: true });
    return true;
  }

  async pullFacts() {
    if (!this.state.dbs.memory) return false;
    const rows = await this.client.query(this.state.dbs.memory, { sorts: [{ timestamp: 'created_time', direction: 'ascending' }] });
    const facts = rows.map((r) => ({ id: r.id, text: titleOf(r), added: r.properties.Added?.date?.start?.slice(0, 10) || null })).filter((f) => f.text);
    this.state.factIds = Object.fromEntries(facts.map((f) => [f.text, f.id]));
    if (this.pendingPushes > 0) return false;
    if (JSON.stringify(facts.map((f) => f.text)) === JSON.stringify(this.vault.facts().map((f) => f.text))) return false;
    this.vault.writeFactsMirror(facts);
    return true;
  }

  async pullProfile() {
    if (!this.state.profile) return;
    const md = `# Profile\n\n${blocksToMd(await this.client.children(this.state.profile.id))}`;
    if (md.trim().length > 12 && md !== this.vault.read('Memory/Profile.md')) this.vault.write('Memory/Profile.md', md);
  }

  async checkInbox() {
    const rows = await this.client.query(this.state.dbs.inbox, { filter: { and: [{ property: 'Send', checkbox: { equals: true } }, { property: 'Status', select: { is_empty: true } }] } });
    for (const row of rows) {
      const text = titleOf(row);
      if (!text) continue;
      await this.client.updatePage(row.id, { Status: prop.select('Working') });
      const res = await this.brain.ask({ text, source: 'notion' });
      const waiting = res.tier === 3 && res.ok && res.jobId;
      if (waiting) this.pendingJobs.set(res.jobId, row.id);
      await this.client.updatePage(row.id, {
        Reply: prop.rich(res.reply), Tier: prop.select(res.tier ? `Tier ${res.tier}` : 'Error'),
        Status: prop.select(waiting ? 'Working' : res.ok ? 'Done' : 'Failed'),
      });
    }
  }

  async finishInboxJob(job) {
    const rowId = this.pendingJobs.get(job.id);
    this.pendingJobs.delete(job.id);
    const url = job.report ? this.state.reports[job.report] : null;
    await this.client.updatePage(rowId, {
      Status: prop.select(job.status === 'done' ? 'Done' : 'Failed'),
      Reply: prop.rich(job.status === 'done' ? `Report ready: ${job.title}. ${job.summary || ''}` : `${job.status}: ${job.error || ''}`),
      ...(url ? { Report: prop.url(url) } : {}),
    });
  }

  // ---- Push what Jarvis changed locally ----
  async push(ev) {
    const db = this.state.dbs;
    switch (ev.kind) {
      case 'task_added':
        this.state.taskIds[ev.text] = (await this.client.createRow(db.tasks, taskProps({ text: ev.text }))).id;
        break;
      case 'task_completed': {
        let id = this.state.taskIds[ev.text];
        if (!id) { await this.pullTasks(); id = this.state.taskIds[ev.text]; }
        if (id) await this.client.updatePage(id, { Done: prop.check(true), Completed: prop.date(localDate()) });
        break;
      }
      case 'fact_added':
        (this.state.factIds ||= {})[ev.text] = (await this.client.createRow(db.memory, factProps({ text: ev.text, added: localDate() }))).id;
        break;
      case 'fact_removed': {
        let id = this.state.factIds?.[ev.text];
        if (!id) { await this.pullFacts(); id = this.state.factIds?.[ev.text]; }
        if (id) { await this.client.trashPage(id); delete this.state.factIds[ev.text]; }
        break;
      }
      case 'priorities':
        for (const id of this.state.priorityIds || []) await this.client.trashPage(id);
        this.state.priorityIds = [];
        for (const [i, p] of ev.items.entries()) this.state.priorityIds.push((await this.client.createRow(db.priorities, { Priority: prop.title(p), Rank: prop.num(i + 1) })).id);
        break;
      case 'daily': {
        const id = await this.dailyPage(ev.date);
        await this.client.append(id, mdToBlocks(`- **${ev.section}** · ${ev.line}`));
        break;
      }
      case 'receipt': {
        const r = ev.r;
        await this.client.createRow(db.receipts, {
          Request: prop.title(r.text || '(empty)'), Time: prop.date(r.at), Tier: prop.select(r.tier ? `Tier ${r.tier}` : 'Error'),
          Route: prop.rich(r.reason), Engine: prop.rich(r.engine), Ms: prop.num(r.ms), OK: prop.check(r.ok), From: prop.select(r.source),
        });
        break;
      }
      case 'report': {
        const page = await this.client.createRow(db.reports, {
          Report: prop.title(ev.title), Created: prop.date(new Date().toISOString()), Skill: prop.rich(ev.meta?.skill || ''),
          Worker: prop.select(ev.meta?.worker), Request: prop.rich(ev.meta?.request || ''),
        }, mdToBlocks(ev.body));
        this.state.reports[ev.path] = page.url;
        break;
      }
      default: return;
    }
    this.save();
  }

  async dailyPage(date) {
    if (this.state.daily[date]) return this.state.daily[date];
    const found = await this.client.query(this.state.dbs.daily, { filter: { property: 'Date', date: { equals: date } } });
    let id = found[0]?.id;
    if (!id) {
      const title = new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
      id = (await this.client.createRow(this.state.dbs.daily, { Day: prop.title(title), Date: prop.date(date) }, mdToBlocks(`Started ${localTime()} by Jarvis.`))).id;
    }
    this.state.daily[date] = id;
    return id;
  }
}

function factProps(f) {
  return { Fact: prop.title(f.text), Added: prop.date(f.added || localDate()) };
}

function taskProps(t) {
  return { Task: prop.title(t.text), Done: prop.check(t.done), ...(t.done ? { Completed: prop.date(localDate()) } : {}) };
}

export { SCHEMAS, plain };
