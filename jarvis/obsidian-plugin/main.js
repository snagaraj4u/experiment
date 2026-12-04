// Jarvis for Obsidian: the second front door. Lives inside your vault, talks to the same Bridge
// as the web HUD, so both see the same conversation, jobs and reports in real time.
// Plain JavaScript (no build step): copy this folder into <vault>/.obsidian/plugins/jarvis/
const { Plugin, ItemView, PluginSettingTab, Setting, Notice, Modal, SuggestModal, requestUrl } = require('obsidian');

const VIEW_TYPE = 'jarvis-view';
const DEFAULTS = { bridgeUrl: 'http://127.0.0.1:7777', token: '', speak: true, openReports: true };
const TIER = { 1: 'Tier 1 · instant', 2: 'Tier 2 · quick', 3: 'Tier 3 · background', 0: 'error' };

class JarvisPlugin extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULTS, await this.loadData());
    this.views = new Set();
    this.status = null;
    this.registerView(VIEW_TYPE, (leaf) => new JarvisView(leaf, this));
    this.addRibbonIcon('bot', 'Open Jarvis', () => this.activate());
    this.addCommand({ id: 'open', name: 'Open Jarvis', callback: () => this.activate() });
    this.addCommand({ id: 'ask', name: 'Ask Jarvis…', callback: () => new AskModal(this.app, 'Ask Jarvis', (t) => this.ask(t)).open() });
    this.addCommand({
      id: 'ask-note', name: 'Ask Jarvis about this note (or selection)…',
      editorCallback: (editor, view) => {
        const sel = editor.getSelection();
        const text = sel || editor.getValue();
        new AskModal(this.app, `Ask about ${sel ? 'the selection' : view.file?.basename || 'this note'}`, (q) => {
          const deep = /^\/deep\s+/i.test(q);
          const body = q.replace(/^\/(deep|quick)\s+/i, '');
          this.ask(`${deep ? '/deep' : '/quick'} ${body}\n\n<note title="${view.file?.basename || ''}">\n${text.slice(0, 12000)}\n</note>`);
        }).open();
      },
    });
    this.addCommand({ id: 'run-skill', name: 'Run a Jarvis skill…', callback: () => this.pickSkill() });
    this.addCommand({ id: 'capture', name: 'Capture a note to today (Jarvis)…', callback: () => new AskModal(this.app, 'Note for today', (t) => this.ask(`note: ${t}`)).open() });
    this.addSettingTab(new JarvisSettings(this.app, this));
    this.app.workspace.onLayoutReady(() => this.connect());
  }

  onunload() { this.events?.close(); }

  async saveSettings() { await this.saveData(this.settings); this.connect(); }

  url(path) { return this.settings.bridgeUrl.replace(/\/+$/, '') + path; }

  async api(path, method = 'GET', body) {
    const res = await requestUrl({
      url: this.url(path), method, throw: false,
      headers: { 'content-type': 'application/json', ...(this.settings.token ? { 'x-jarvis-token': this.settings.token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status >= 400) throw new Error(res.json?.error || `Bridge answered ${res.status}`);
    return res.json;
  }

  connect() {
    this.events?.close();
    const q = this.settings.token ? `?token=${encodeURIComponent(this.settings.token)}` : '';
    const es = new EventSource(this.url(`/api/events${q}`));
    this.events = es;
    for (const type of ['hello', 'heard', 'route', 'delta', 'reply', 'job', 'log', 'finished', 'changed']) {
      es.addEventListener(type, (m) => { try { this.dispatch(JSON.parse(m.data)); } catch (e) { console.error('Jarvis event', e); } });
    }
    es.onopen = () => { this.online = true; this.views.forEach((v) => v.setOnline(true)); };
    es.onerror = () => { this.online = false; this.views.forEach((v) => v.setOnline(false)); };
  }

  dispatch(ev) {
    if (ev.type === 'hello') { this.status = ev; }
    if (ev.type === 'finished') {
      new Notice(ev.speak, 8000);
      if (this.settings.speak && ev.job?.source === 'obsidian') this.say(ev.speak);
      if (this.settings.openReports && ev.job?.source === 'obsidian' && ev.job?.report) this.openVaultFile(ev.job.report);
    }
    this.views.forEach((v) => v.onEvent(ev));
  }

  async ask(text) {
    await this.activate();
    try {
      const res = await this.api('/api/ask', 'POST', { text, source: 'obsidian' });
      this.views.forEach((v) => v.onAnswer(res));
      if (this.settings.speak) this.say(res.speak || res.reply);
      return res;
    } catch (e) {
      new Notice(`Jarvis: ${e.message}. Is the Bridge running? (npm start)`);
    }
  }

  say(text) {
    if (!text || !window.speechSynthesis) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1.04;
    this.views.forEach((v) => v.setSpeaking(true));
    u.onend = u.onerror = () => this.views.forEach((v) => v.setSpeaking(false));
    speechSynthesis.speak(u);
  }

  async pickSkill() {
    try {
      const dash = await this.api('/api/dashboard');
      new SkillModal(this.app, dash.skills || [], (skill) => {
        new AskModal(this.app, `${skill.name}: details (optional)`, async (input) => {
          await this.api('/api/skills/run', 'POST', { skill: skill.id, input, source: 'obsidian' });
          new Notice(`Jarvis started: ${skill.name}`);
          this.activate('terminal');
        }, true).open();
      }).open();
    } catch (e) { new Notice(`Jarvis: ${e.message}`); }
  }

  // Reports live in the Jarvis vault. If this Obsidian vault is that vault, open the note directly.
  async openVaultFile(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file) { await this.app.workspace.getLeaf('tab').openFile(file); return; }
    try {
      const f = await this.api(`/api/vault/file?path=${encodeURIComponent(path)}`);
      new ReportModal(this.app, path, f.text, this).open();
    } catch (e) { new Notice(`Jarvis: ${e.message}`); }
  }

  async activate(tab) {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) { leaf = this.app.workspace.getRightLeaf(false); await leaf.setViewState({ type: VIEW_TYPE, active: true }); }
    this.app.workspace.revealLeaf(leaf);
    if (tab && leaf.view?.setTab) leaf.view.setTab(tab);
  }
}

class JarvisView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.tab = 'talk';
    this.bubbles = new Map();
    this.logs = new Map();
    this.jobs = [];
    this.selectedJob = null;
  }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return 'Jarvis'; }
  getIcon() { return 'bot'; }

  async onOpen() {
    this.plugin.views.add(this);
    const root = this.contentEl;
    root.empty(); root.addClass('jarvis-root');
    const head = root.createDiv('jarvis-head');
    this.orb = head.createDiv('jarvis-orb');
    this.orb.createDiv('jarvis-orb-core');
    const info = head.createDiv('jarvis-info');
    info.createDiv({ cls: 'jarvis-title', text: 'Jarvis' });
    this.stateEl = info.createDiv({ cls: 'jarvis-state', text: 'Connecting to the Bridge…' });
    this.engineEl = head.createEl('button', { cls: 'jarvis-engine', text: 'Claude' });
    this.engineEl.onclick = async () => {
      const next = (this.plugin.status?.engine || 'claude') === 'claude' ? 'codex' : 'claude';
      try { this.plugin.status = await this.plugin.api('/api/engine', 'POST', { engine: next }); this.renderEngine(); new Notice(`Background work now runs on ${next === 'codex' ? 'Codex' : 'Claude Code'}`); } catch (e) { new Notice(e.message); }
    };

    const tabs = root.createDiv('jarvis-tabs');
    this.tabButtons = {};
    for (const [id, label] of [['talk', 'Talk'], ['dash', 'Dashboard'], ['terminal', 'Terminal']]) {
      const b = tabs.createEl('button', { text: label });
      b.onclick = () => this.setTab(id);
      this.tabButtons[id] = b;
    }
    this.panes = { talk: root.createDiv('jarvis-pane'), dash: root.createDiv('jarvis-pane'), terminal: root.createDiv('jarvis-pane') };

    // Talk
    this.convo = this.panes.talk.createDiv('jarvis-convo');
    const form = this.panes.talk.createEl('form', { cls: 'jarvis-composer' });
    this.input = form.createEl('textarea', { attr: { rows: 2, placeholder: 'Ask Jarvis… (Enter to send)' } });
    this.mic = form.createEl('button', { cls: 'jarvis-mic', text: 'Talk', attr: { type: 'button', title: 'Record (uses the Bridge\'s Whisper server)' } });
    form.createEl('button', { cls: 'mod-cta', text: 'Send' });
    form.onsubmit = (e) => { e.preventDefault(); const t = this.input.value.trim(); if (t) { this.input.value = ''; this.plugin.ask(t); } };
    this.input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
    this.mic.onclick = () => this.toggleRecord();

    // Terminal
    this.jobSelect = this.panes.terminal.createEl('select', { cls: 'dropdown jarvis-jobselect' });
    this.jobSelect.onchange = () => this.showJob(this.jobSelect.value);
    this.termActions = this.panes.terminal.createDiv('jarvis-term-actions');
    this.term = this.panes.terminal.createEl('pre', { cls: 'jarvis-term' });

    this.setTab('talk');
    this.setOnline(this.plugin.online);
    await this.refresh();
  }

  async onClose() { this.plugin.views.delete(this); }

  setTab(id) {
    this.tab = id;
    for (const [k, el] of Object.entries(this.panes)) el.toggleClass('is-active', k === id);
    for (const [k, b] of Object.entries(this.tabButtons)) b.toggleClass('is-active', k === id);
    if (id === 'dash') this.refresh();
  }

  setOnline(on) {
    this.orb?.toggleClass('is-offline', !on);
    if (this.stateEl) this.stateEl.setText(on ? 'Ready' : 'Bridge offline: run "npm start" in the jarvis folder');
  }
  setSpeaking(on) { this.orb?.toggleClass('is-speaking', on); if (on) this.stateEl.setText('Speaking…'); else this.stateEl.setText('Ready'); }
  setThinking(tier) { this.orb.removeClass('t1', 't2', 't3'); this.orb.addClass(`t${tier || 1}`, 'is-thinking'); }
  renderEngine() { this.engineEl.setText((this.plugin.status?.engine || 'claude') === 'codex' ? 'Codex' : 'Claude'); }

  async refresh() {
    try {
      const d = await this.plugin.api('/api/dashboard');
      this.plugin.status = d.status; this.renderEngine();
      this.jobs = d.jobs || [];
      this.renderDash(d);
      this.renderJobSelect();
      if (!this.bubbles.size && d.conversation?.length) {
        for (const c of d.conversation.slice(-5)) { const b = this.bubble(`h${Math.random()}`, c.user, 'earlier'); b.meta.setText('earlier today'); b.body.setText(c.reply); }
      }
    } catch { this.setOnline(false); }
  }

  renderDash(d) {
    const p = this.panes.dash; p.empty();
    p.createEl('h4', { text: 'Priorities' });
    const ol = p.createEl('ol');
    (d.priorities || []).forEach((x) => ol.createEl('li', { text: x }));
    p.createEl('h4', { text: 'Tasks' });
    const ul = p.createEl('ul', { cls: 'contains-task-list' });
    for (const t of (d.tasks || []).filter((x) => !x.done).slice(0, 12)) {
      const li = ul.createEl('li', { cls: 'task-list-item' });
      const cb = li.createEl('input', { type: 'checkbox', cls: 'task-list-item-checkbox' });
      cb.onchange = async () => { await this.plugin.api('/api/tasks/complete', 'POST', { text: t.text }); this.refresh(); };
      li.appendText(` ${t.text}`);
    }
    p.createEl('h4', { text: 'Skills' });
    const sk = p.createDiv('jarvis-skills');
    for (const s of d.skills || []) {
      const b = sk.createEl('button', { text: s.name, attr: { title: s.description } });
      b.onclick = () => new AskModal(this.app, `${s.name}: details (optional)`, async (input) => { await this.plugin.api('/api/skills/run', 'POST', { skill: s.id, input, source: 'obsidian' }); this.setTab('terminal'); }, true).open();
    }
    p.createEl('h4', { text: 'Recent reports' });
    const rl = p.createEl('ul');
    for (const r of (d.reports || []).slice(0, 8)) {
      const a = rl.createEl('li').createEl('a', { text: r.name, href: '#' });
      a.onclick = (e) => { e.preventDefault(); this.plugin.openVaultFile(r.path); };
    }
    const rs = d.receipts || [];
    p.createEl('h4', { text: 'Today' });
    p.createEl('p', { cls: 'jarvis-dim', text: `${rs.length} requests: ${rs.filter((r) => r.tier === 1).length} instant, ${rs.filter((r) => r.tier === 2).length} quick, ${rs.filter((r) => r.tier === 3).length} background.` });
  }

  bubble(id, text, source) {
    if (this.bubbles.has(id)) return this.bubbles.get(id);
    const you = this.convo.createDiv('jarvis-msg jarvis-you');
    you.createDiv({ cls: 'jarvis-meta', text: source === 'obsidian' || source === 'earlier' ? 'You' : `You · from ${source}` });
    you.createDiv({ text });
    const j = this.convo.createDiv('jarvis-msg jarvis-reply');
    const meta = j.createDiv({ cls: 'jarvis-meta', text: 'routing…' });
    const body = j.createDiv('jarvis-body');
    const b = { you, j, meta, body, text: '', done: false };
    this.bubbles.set(id, b);
    this.convo.scrollTop = this.convo.scrollHeight;
    return b;
  }
  finish(b, ev) {
    if (b.done) return; b.done = true;
    b.meta.setText(`${TIER[ev.tier] || ''} · ${ev.reason || ''}`);
    b.meta.className = `jarvis-meta t${ev.tier}`;
    b.body.setText(ev.reply);
    if (ev.jobId) {
      const btn = b.j.createEl('button', { cls: 'jarvis-joblink', text: 'Watch the terminal' });
      btn.onclick = () => { this.setTab('terminal'); this.showJob(ev.jobId); };
    }
    this.orb.removeClass('is-thinking');
    this.convo.scrollTop = this.convo.scrollHeight;
  }

  onAnswer(res) { this.finish(this.bubble(res.id, res.text, res.source), res); }

  onEvent(ev) {
    switch (ev.type) {
      case 'heard': this.bubble(ev.id, ev.text, ev.source); this.orb.addClass('is-thinking'); this.stateEl.setText('Thinking…'); break;
      case 'route': { const b = this.bubble(ev.id, '', ev.source); b.meta.setText(`${TIER[ev.tier]} · ${ev.reason}`); this.setThinking(ev.tier); break; }
      case 'delta': { const b = this.bubbles.get(ev.id); if (b) { b.text += ev.delta; b.body.setText(b.text); this.convo.scrollTop = this.convo.scrollHeight; } break; }
      case 'reply': this.finish(this.bubble(ev.id, '', ev.source), ev); if (!this.orb.hasClass('is-speaking')) this.stateEl.setText('Ready'); break;
      case 'job': {
        const i = this.jobs.findIndex((x) => x.id === ev.job.id);
        if (i >= 0) this.jobs[i] = ev.job; else this.jobs.unshift(ev.job);
        this.renderJobSelect();
        if (ev.job.status === 'running' && !this.selectedJob) this.showJob(ev.job.id);
        if (ev.job.id === this.selectedJob) this.renderTermActions();
        break;
      }
      case 'log':
        if (!this.logs.has(ev.id)) this.logs.set(ev.id, []);
        this.logs.get(ev.id).push([ev.kind, ev.line]);
        if (ev.id === this.selectedJob) { this.term.createSpan({ cls: `jarvis-${ev.kind}`, text: `${ev.line}\n` }); this.term.scrollTop = this.term.scrollHeight; }
        break;
      case 'finished': this.convo.createDiv({ cls: 'jarvis-msg jarvis-reply', text: ev.speak }); break;
      case 'changed': if (this.tab === 'dash') this.refresh(); break;
    }
  }

  renderJobSelect() {
    const cur = this.selectedJob;
    this.jobSelect.empty();
    if (!this.jobs.length) { this.jobSelect.createEl('option', { text: 'No background jobs yet', value: '' }); return; }
    for (const j of this.jobs.slice(0, 20)) this.jobSelect.createEl('option', { text: `${j.status === 'running' ? '● ' : ''}${j.title} — ${j.status}`, value: j.id });
    if (cur) this.jobSelect.value = cur;
  }
  renderTermActions() {
    this.termActions.empty();
    const j = this.jobs.find((x) => x.id === this.selectedJob);
    if (!j) return;
    if (j.report) { const b = this.termActions.createEl('button', { text: 'Open report' }); b.onclick = () => this.plugin.openVaultFile(j.report); }
    if (j.status === 'running' || j.status === 'queued') { const b = this.termActions.createEl('button', { text: 'Stop' }); b.onclick = () => this.plugin.api(`/api/jobs/${j.id}/cancel`, 'POST', {}); }
  }
  async showJob(id) {
    if (!id) return;
    this.selectedJob = id; this.jobSelect.value = id;
    if (!this.logs.has(id)) {
      try { const j = await this.plugin.api(`/api/jobs/${encodeURIComponent(id)}`); this.logs.set(id, (j.log || []).map((l) => [l.kind, l.line])); } catch { this.logs.set(id, []); }
    }
    this.term.empty();
    for (const [kind, line] of this.logs.get(id)) this.term.createSpan({ cls: `jarvis-${kind}`, text: `${line}\n` });
    this.term.scrollTop = this.term.scrollHeight;
    this.renderTermActions();
  }

  // Obsidian's built-in browser engine has no free speech recognition, so the mic records audio
  // and the Bridge transcribes it with Whisper (speech mode "local").
  async toggleRecord() {
    if (this.recorder?.state === 'recording') { this.recorder.stop(); return; }
    if (this.plugin.status?.speech?.mode !== 'local') {
      try { this.plugin.status = await this.plugin.api('/api/status'); } catch { /* offline */ }
    }
    if (this.plugin.status?.speech?.mode !== 'local') { new Notice('Voice input in Obsidian needs the Whisper server (speech mode "local"). See the README, or use the web HUD for voice.'); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks = [];
      this.recorder = new MediaRecorder(stream);
      this.recorder.ondataavailable = (e) => chunks.push(e.data);
      this.recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        this.mic.setText('Talk'); this.mic.removeClass('is-live'); this.stateEl.setText('Transcribing…');
        const blob = new Blob(chunks, { type: this.recorder.mimeType });
        const res = await fetch(this.plugin.url('/api/speech/transcribe'), { method: 'POST', headers: { 'content-type': blob.type, ...(this.plugin.settings.token ? { 'x-jarvis-token': this.plugin.settings.token } : {}) }, body: blob });
        const j = await res.json();
        if (j.text) this.plugin.ask(j.text); else this.stateEl.setText('Didn\'t catch that.');
      };
      this.recorder.start();
      this.mic.setText('Stop'); this.mic.addClass('is-live'); this.stateEl.setText('Listening…');
    } catch (e) { new Notice(`Microphone: ${e.message}`); }
  }
}

class AskModal extends Modal {
  constructor(app, title, onSubmit, allowEmpty = false) { super(app); this.title = title; this.onSubmit = onSubmit; this.allowEmpty = allowEmpty; }
  onOpen() {
    this.titleEl.setText(this.title);
    const ta = this.contentEl.createEl('textarea', { cls: 'jarvis-modal-input', attr: { rows: 3, placeholder: 'Type and press Enter. Start with /deep for background work.' } });
    ta.focus();
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const v = ta.value.trim();
        if (v || this.allowEmpty) { this.close(); this.onSubmit(v); }
      }
    });
  }
  onClose() { this.contentEl.empty(); }
}

class SkillModal extends SuggestModal {
  constructor(app, skills, onPick) { super(app); this.skills = skills; this.onPick = onPick; this.setPlaceholder('Pick a skill to run'); }
  getSuggestions(q) { q = q.toLowerCase(); return this.skills.filter((s) => `${s.name} ${s.description}`.toLowerCase().includes(q)); }
  renderSuggestion(s, el) { el.createDiv({ text: s.name }); el.createEl('small', { text: s.description, cls: 'jarvis-dim' }); }
  onChooseSuggestion(s) { this.onPick(s); }
}

class ReportModal extends Modal {
  constructor(app, path, text, plugin) { super(app); this.path = path; this.text = text; this.plugin = plugin; }
  async onOpen() {
    this.titleEl.setText(this.path);
    const { MarkdownRenderer } = require('obsidian');
    await MarkdownRenderer.render(this.app, this.text.replace(/^---[\s\S]*?---\s*/, ''), this.contentEl, '', this.plugin);
  }
  onClose() { this.contentEl.empty(); }
}

class JarvisSettings extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    const c = this.containerEl; c.empty();
    new Setting(c).setName('Bridge address').setDesc('Where the Jarvis Bridge runs. Default: http://127.0.0.1:7777')
      .addText((t) => t.setValue(this.plugin.settings.bridgeUrl).onChange(async (v) => { this.plugin.settings.bridgeUrl = v.trim() || DEFAULTS.bridgeUrl; await this.plugin.saveSettings(); }));
    new Setting(c).setName('Token').setDesc('Only if you set a token in jarvis.config.json')
      .addText((t) => t.setValue(this.plugin.settings.token).onChange(async (v) => { this.plugin.settings.token = v.trim(); await this.plugin.saveSettings(); }));
    new Setting(c).setName('Read replies aloud')
      .addToggle((t) => t.setValue(this.plugin.settings.speak).onChange(async (v) => { this.plugin.settings.speak = v; await this.plugin.saveSettings(); }));
    new Setting(c).setName('Open reports when they are ready').setDesc('For background jobs you started from Obsidian')
      .addToggle((t) => t.setValue(this.plugin.settings.openReports).onChange(async (v) => { this.plugin.settings.openReports = v; await this.plugin.saveSettings(); }));
  }
}

module.exports = JarvisPlugin;
