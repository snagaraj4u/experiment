// Jarvis HUD: the web front door. Talks to the Bridge over HTTP + live events (SSE).
{
  const $ = (id) => document.getElementById(id);
  const esc = window.escapeHtml;
  const SOURCE = 'hud';
  const store = {
    get(k, d) { try { const v = localStorage.getItem(`jarvis.${k}`); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(`jarvis.${k}`, JSON.stringify(v)); } catch { /* private mode */ } },
  };

  // ---------- Bridge client ----------
  const params = new URLSearchParams(location.search);
  if (params.get('token')) store.set('token', params.get('token'));
  const token = store.get('token', '');
  const headers = (extra = {}) => ({ ...(token ? { 'x-jarvis-token': token } : {}), ...extra });
  async function api(path, opts = {}) {
    const res = await fetch(path, { ...opts, headers: headers(opts.body && typeof opts.body === 'string' ? { 'content-type': 'application/json' } : {}) });
    const ct = res.headers.get('content-type') || '';
    const body = ct.includes('json') ? await res.json() : await res.blob();
    if (!res.ok) throw new Error(body?.error || `HTTP ${res.status}`);
    return body;
  }
  const live = {
    mode: 'live',
    status: () => api('/api/status'),
    dashboard: () => api('/api/dashboard'),
    ask: (text, source) => api('/api/ask', { method: 'POST', body: JSON.stringify({ text, source }) }),
    setEngine: (engine) => api('/api/engine', { method: 'POST', body: JSON.stringify({ engine }) }),
    addTask: (text) => api('/api/tasks', { method: 'POST', body: JSON.stringify({ text }) }),
    completeTask: (text) => api('/api/tasks/complete', { method: 'POST', body: JSON.stringify({ text }) }),
    runSkill: (skill, input) => api('/api/skills/run', { method: 'POST', body: JSON.stringify({ skill, input, source: SOURCE }) }),
    cancelJob: (id) => api(`/api/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: '{}' }),
    job: (id) => api(`/api/jobs/${encodeURIComponent(id)}`),
    file: (path) => api(`/api/vault/file?path=${encodeURIComponent(path)}`),
    transcribe: async (blob) => (await fetch('/api/speech/transcribe', { method: 'POST', headers: headers({ 'content-type': blob.type }), body: blob }).then((r) => r.json())).text,
    speak: async (text) => api('/api/speech/speak', { method: 'POST', body: JSON.stringify({ text }) }),
  };
  let bridge = live;
  let status = {};

  // ---------- Conversation ----------
  const bubbles = new Map(); // request id → { you, jarvis }
  const mine = new Set();    // request ids this window sent (only this window speaks them)
  const convo = $('convo');
  const tierLabel = { 1: 'Tier 1 · instant', 2: 'Tier 2 · quick', 3: 'Tier 3 · background', 0: 'error' };

  function bubbleFor(id, text, source) {
    if (bubbles.has(id)) return bubbles.get(id);
    const you = document.createElement('div');
    you.className = 'msg you';
    you.innerHTML = `<div class="meta">${source === SOURCE ? 'You' : `You · from ${esc(source)}`}</div>`;
    you.append(document.createTextNode(text));
    const jarvis = document.createElement('div');
    jarvis.className = 'msg jarvis';
    jarvis.innerHTML = '<div class="meta"><span class="tier t0">routing…</span></div><span class="body"></span>';
    convo.append(you, jarvis);
    const b = { you, jarvis, body: jarvis.querySelector('.body'), meta: jarvis.querySelector('.meta'), text: '' };
    bubbles.set(id, b);
    scrollDown();
    return b;
  }
  function setRoute(b, tier, reason) {
    b.meta.innerHTML = `<span class="tier t${tier || 0}">${esc(tierLabel[tier] || 'routing')}</span><span>${esc(reason || '')}</span>`;
  }
  function finishBubble(b, ev) {
    setRoute(b, ev.tier, `${ev.reason || ''}${ev.ms != null ? ` · ${ev.ms < 1000 ? `${ev.ms} ms` : `${(ev.ms / 1000).toFixed(1)} s`}` : ''}`);
    b.body.textContent = ev.reply;
    if (ev.jobId) {
      const btn = document.createElement('button');
      btn.className = 'job-link'; btn.textContent = 'Watch the terminal';
      btn.onclick = () => openJobTab(ev.jobId);
      b.jarvis.append(document.createElement('br'), btn);
      openJobTab(ev.jobId, { focus: true });
    }
    scrollDown();
  }
  const scrollDown = () => { convo.scrollTop = convo.scrollHeight; };
  function system(text) {
    const d = document.createElement('div');
    d.className = 'msg jarvis'; d.textContent = text;
    convo.append(d); scrollDown();
  }

  async function send(text) {
    text = text.trim();
    if (!text) return;
    setState('thinking', 1, 'Routing…');
    try {
      const res = await bridge.ask(text, SOURCE);
      mine.add(res.id);
      const b = bubbleFor(res.id, text, SOURCE);
      if (!b.done) { finishBubble(b, res); b.done = true; }
      if (voiceOn()) speak(res.speak || res.reply, res.tier); else setState('idle');
    } catch (e) {
      system(`Couldn't reach the Bridge: ${e.message}`);
      setState('idle');
    }
  }

  // ---------- Live events ----------
  function onEvent(ev) {
    switch (ev.type) {
      case 'heard': bubbleFor(ev.id, ev.text, ev.source); if (ev.source !== SOURCE) setState('thinking', 1, `Heard from ${ev.source}…`); break;
      case 'route': { const b = bubbleFor(ev.id, '', ev.source); setRoute(b, ev.tier, ev.reason); window.Orb?.setTier(ev.tier); setStateText(ev.tier === 3 ? 'Starting background work…' : ev.tier === 2 ? 'Thinking…' : 'Looking it up…'); break; }
      case 'delta': { const b = bubbles.get(ev.id); if (b) { b.text += ev.delta; b.body.textContent = b.text; scrollDown(); } break; }
      case 'reply': { const b = bubbleFor(ev.id, ev.text || '', ev.source); if (!b.done) { finishBubble(b, ev); b.done = true; } if (ev.source !== SOURCE) setState('idle'); break; }
      case 'job': upsertJob(ev.job); break;
      case 'log': appendLog(ev.id, ev.kind, ev.line); break;
      case 'finished':
        upsertJob(ev.job);
        system(ev.speak);
        if (voiceOn() && ['hud', 'schedule'].includes(ev.job.source)) speak(ev.speak, 3);
        break;
      case 'changed': refresh(); break;
    }
  }
  function connectEvents() {
    const es = new EventSource(`/api/events${token ? `?token=${encodeURIComponent(token)}` : ''}`);
    for (const t of ['hello', 'heard', 'route', 'delta', 'reply', 'job', 'log', 'finished', 'changed']) {
      es.addEventListener(t, (m) => { try { onEvent(JSON.parse(m.data)); } catch { /* ignore */ } });
    }
    es.onopen = () => { $('bridgeDot').className = 'dot on'; };
    es.onerror = () => { $('bridgeDot').className = 'dot off'; };
  }

  // ---------- Dashboard ----------
  let dash = { jobs: [], reports: [], receipts: [] };
  async function refresh() {
    try { dash = await bridge.dashboard(); } catch { return; }
    status = dash.status || status;
    renderStatus(); renderToday(); renderPane();
  }
  function renderStatus() {
    $('appName').textContent = status.name || 'Jarvis';
    $('quickModel').textContent = status.llm ? prettyModel(status.models?.quick) : 'off';
    $('engClaude').setAttribute('aria-pressed', String(status.engine !== 'codex'));
    $('engCodex').setAttribute('aria-pressed', String(status.engine === 'codex'));
    const n = status.notion || {};
    $('notionChip').hidden = !n.enabled;
    if (n.enabled) {
      if (n.home) $('notionChip').href = n.home; else $('notionChip').removeAttribute('href');
      $('notionDot').className = `dot ${n.ok ? 'on' : n.error ? 'off' : ''}`;
      $('notionText').textContent = n.ok ? 'Notion' : n.error ? 'Notion: needs attention' : 'Notion: connecting';
      $('notionChip').title = n.error || (n.lastSync ? `Second brain in sync · last check ${new Date(n.lastSync).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Open your second brain in Notion');
    }
  }
  function renderToday() {
    const p = dash.priorities || [];
    $('priorities').innerHTML = p.length ? p.map((x) => `<li><span>${esc(x)}</span></li>`).join('') : '<li class="empty">Say "my priorities are: …"</li>';
    const tasks = (dash.tasks || []).slice().sort((a, b) => a.done - b.done).slice(0, 14);
    $('tasks').innerHTML = tasks.length ? tasks.map((t, i) => `<li class="${t.done ? 'done' : ''}"><input type="checkbox" id="task${i}" data-text="${esc(t.text)}" ${t.done ? 'checked disabled' : ''}><label for="task${i}"><span>${esc(t.text)}</span></label></li>`).join('') : '<li class="empty">No tasks yet.</li>';
    const facts = dash.facts || [];
    $('facts').innerHTML = facts.length ? facts.slice(-12).reverse().map((f) => `<li title="${esc(f.added ? `Saved ${f.added}` : '')}"><span>${esc(f.text)}</span><button data-forget="${esc(f.text)}" aria-label="Forget this">×</button></li>`).join('') : '<li class="empty">Say "remember that …"</li>';
    $('skills').innerHTML = (dash.skills || []).map((s) => `<button data-skill="${esc(s.id)}" title="${esc(s.description)}">${esc(s.name)}</button>`).join('') || '<div class="empty">Add skills to the Skills folder.</div>';
  }
  $('tasks').addEventListener('change', async (e) => {
    if (e.target.matches('input[type=checkbox]')) { await bridge.completeTask(e.target.dataset.text); refresh(); }
  });
  $('addTask').addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = $('taskInput').value.trim(); if (!v) return;
    $('taskInput').value = ''; await bridge.addTask(v); refresh();
  });
  $('facts').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-forget]'); if (!b) return;
    await bridge.ask(`forget ${b.dataset.forget}`, SOURCE); refresh();
  });
  $('skills').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-skill]'); if (!b) return;
    const input = $('input');
    input.value = `run ${b.dataset.skill}: `; input.focus(); autosize();
    setStateText('Add details after the colon (or nothing), then press Enter.');
  });

  // ---------- Work tabs: Jobs, Reports, Receipts, and one terminal per job ----------
  const fixedTabs = [['jobs', 'Jobs'], ['reports', 'Reports'], ['receipts', 'Receipts']];
  const termTabs = [];
  let activeTab = store.get('tab', 'jobs');
  const logs = new Map();
  function renderTabs() {
    $('tabs').innerHTML = [...fixedTabs.map(([id, label]) => `<button role="tab" data-tab="${id}" aria-selected="${activeTab === id}">${label}</button>`),
      ...termTabs.map((id) => { const j = dash.jobs?.find((x) => x.id === id); return `<button role="tab" data-tab="job:${esc(id)}" aria-selected="${activeTab === `job:${id}`}"><span class="dot ${j?.status === 'running' ? 'on' : ''}"></span>${esc(shorten(j?.title || 'Job', 18))}<span class="x" data-close="${esc(id)}" aria-label="Close tab">×</span></button>`; })].join('');
  }
  $('tabs').addEventListener('click', (e) => {
    const close = e.target.closest('[data-close]');
    if (close) { const i = termTabs.indexOf(close.dataset.close); if (i >= 0) termTabs.splice(i, 1); if (activeTab === `job:${close.dataset.close}`) activeTab = 'jobs'; renderPane(); return; }
    const t = e.target.closest('[data-tab]'); if (!t) return;
    activeTab = t.dataset.tab; store.set('tab', activeTab.startsWith('job:') ? 'jobs' : activeTab); renderPane();
  });
  async function openJobTab(id, { focus = true } = {}) {
    if (!termTabs.includes(id)) termTabs.push(id);
    if (!logs.has(id)) {
      logs.set(id, []);
      try { const j = await bridge.job(id); logs.set(id, (j.log || []).map((l) => [l.kind, l.line])); upsertJob(j, false); } catch { /* new job */ }
    }
    if (focus) activeTab = `job:${id}`;
    renderPane();
  }
  function upsertJob(job, render = true) {
    if (!job?.id) return;
    const { log, ...j } = job;
    const i = dash.jobs.findIndex((x) => x.id === j.id);
    if (i >= 0) dash.jobs[i] = { ...dash.jobs[i], ...j }; else dash.jobs.unshift(j);
    if (j.status === 'running') window.Orb?.state === 'idle' && window.Orb.setTier(3);
    if (render) renderPane();
  }
  function appendLog(id, kind, line) {
    if (!logs.has(id)) logs.set(id, []);
    logs.get(id).push([kind, line]);
    if (activeTab === `job:${id}`) {
      const term = $('pane').querySelector('.term');
      if (term) { const s = document.createElement('span'); s.className = kind; s.textContent = `${line}\n`; term.append(s); $('pane').scrollTop = $('pane').scrollHeight; }
    }
  }
  function renderPane() {
    renderTabs();
    const pane = $('pane');
    if (activeTab === 'jobs') {
      const jobs = dash.jobs || [];
      pane.innerHTML = jobs.length ? jobs.map((j) => `<button class="job" data-job="${esc(j.id)}"><div class="row"><span class="t">${esc(j.title)}</span><span class="badge ${esc(j.status)}">${esc(j.status)}</span></div><div class="s">${esc(j.worker || '')} · ${esc(ago(j.createdAt))}${j.summary ? ` · ${esc(shorten(j.summary, 90))}` : ''}${j.error ? ` · ${esc(j.error)}` : ''}</div></button>`).join('')
        : '<p class="empty">No background jobs yet. Ask for real work, like "research the best AI test tools", or click a skill.</p>';
    } else if (activeTab === 'reports') {
      const r = dash.reports || [];
      pane.innerHTML = r.length ? `<div class="list">${r.map((x) => `<div class="row2"><button data-report="${esc(x.path)}">${esc(x.name)}<br><small>${esc(ago(x.mtime))}</small></button>${x.notionUrl ? `<a class="nlink" href="${esc(x.notionUrl)}" target="_blank" rel="noopener">Open in Notion</a>` : ''}</div>`).join('')}</div>` : '<p class="empty">Reports from background work appear here (and in Notion, if connected).</p>';
    } else if (activeTab === 'receipts') {
      const rs = (dash.receipts || []).slice().reverse();
      const by = [1, 2, 3].map((t) => rs.filter((x) => x.tier === t).length); const total = rs.length || 1;
      pane.innerHTML = rs.length ? `<p class="empty">${rs.length} request${rs.length === 1 ? "" : "s"} today: ${by[0]} instant, ${by[1]} quick, ${by[2]} background.</p>
        <div class="tally">${[1, 2, 3].map((t) => `<i style="width:${(by[t - 1] / total) * 100}%;background:var(--t${t})"></i>`).join('')}</div>
        <table class="rc"><tbody>${rs.map((x) => `<tr><td class="n">${esc(x.time)}</td><td><span class="tier t${x.tier}"></span></td><td>${esc(x.text)}<br><small class="empty">${esc(x.reason)} · ${esc(x.engine)}</small></td><td class="n">${x.ms != null ? esc(x.ms < 1000 ? `${x.ms} ms` : `${(x.ms / 1000).toFixed(1)} s`) : ''}</td></tr>`).join('')}</tbody></table>`
        : '<p class="empty">Every request gets a receipt here: tier, engine, time taken.</p>';
    } else if (activeTab.startsWith('job:')) {
      const id = activeTab.slice(4); const j = dash.jobs.find((x) => x.id === id) || { title: 'Job', status: '' };
      pane.innerHTML = `<div class="term-head"><div><strong>${esc(j.title)}</strong> <span class="badge ${esc(j.status)}">${esc(j.status)}</span></div><div>${j.report ? `<button class="btn" data-report="${esc(j.report)}">Open report</button>` : ''}${j.status === 'running' || j.status === 'queued' ? ` <button class="btn" data-cancel="${esc(id)}">Stop</button>` : ''}</div></div><div class="term"></div>`;
      const term = pane.querySelector('.term');
      for (const [kind, line] of logs.get(id) || []) { const s = document.createElement('span'); s.className = kind; s.textContent = `${line}\n`; term.append(s); }
      pane.scrollTop = pane.scrollHeight;
    }
  }
  $('pane').addEventListener('click', async (e) => {
    const job = e.target.closest('[data-job]'); if (job) return openJobTab(job.dataset.job);
    const rep = e.target.closest('[data-report]'); if (rep) return openReport(rep.dataset.report);
    const c = e.target.closest('[data-cancel]'); if (c) { await bridge.cancelJob(c.dataset.cancel); }
  });
  async function openReport(path) {
    try {
      const f = await bridge.file(path);
      $('readerTitle').textContent = path.replace(/^Reports\//, '').replace(/\.md$/, '');
      $('readerBody').innerHTML = window.renderMarkdown(f.text);
      $('reader').showModal();
    } catch (e) { system(`Couldn't open ${path}: ${e.message}`); }
  }
  $('readerClose').onclick = () => $('reader').close();

  // ---------- Engine switch ----------
  for (const [btn, engine] of [['engClaude', 'claude'], ['engCodex', 'codex']]) {
    $(btn).onclick = async () => { status = await bridge.setEngine(engine); renderStatus(); setStateText(`Background work now runs on ${engine === 'codex' ? 'Codex' : 'Claude Code'}.`); };
  }

  // ---------- Voice ----------
  const voiceOn = () => store.get('voice', true);
  const renderVoice = () => { $('voiceBtn').setAttribute('aria-pressed', String(voiceOn())); $('voiceBtn').textContent = voiceOn() ? 'Voice on' : 'Voice off'; };
  $('voiceBtn').onclick = () => { store.set('voice', !voiceOn()); if (!voiceOn()) speechSynthesis?.cancel(); renderVoice(); };

  function setState(s, tier, text) {
    window.Orb?.setState(s, tier);
    if (text !== undefined) setStateText(text);
    else if (s === 'idle') setStateText('Ready. Click the core or press Space to talk.');
  }
  function setStateText(t) { $('state').textContent = t; }

  let audioEl = null;
  async function speak(text, tier) {
    if (!text) return setState('idle');
    setState('speaking', tier, 'Speaking… (click the core to stop)');
    const done = () => { if (window.Orb?.state === 'speaking') setState('idle'); };
    if (status.speech?.mode === 'local' && bridge.speak) {
      try {
        const blob = await bridge.speak(text);
        audioEl = new Audio(URL.createObjectURL(blob));
        audioEl.onended = done; await audioEl.play(); return;
      } catch { /* fall back to the browser voice */ }
    }
    if (!('speechSynthesis' in window)) return done();
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = speechSynthesis.getVoices().find((x) => /en-(GB|US)/.test(x.lang) && /Daniel|Google UK English Male|Arthur|Guy|Ryan/.test(x.name));
    if (v) u.voice = v;
    u.rate = 1.04; u.onend = done; u.onerror = done;
    speechSynthesis.speak(u);
  }
  function stopSpeaking() { speechSynthesis?.cancel(); if (audioEl) { audioEl.pause(); audioEl = null; } setState('idle'); }

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null; let listening = false; let meter = null;
  async function startMeter() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ac = new AudioContext(); const an = ac.createAnalyser(); an.fftSize = 512;
      ac.createMediaStreamSource(stream).connect(an);
      const data = new Uint8Array(an.fftSize);
      let raf = 0;
      const tick = () => { an.getByteTimeDomainData(data); let sum = 0; for (const x of data) sum += ((x - 128) / 128) ** 2; window.Orb?.setLevel(Math.sqrt(sum / data.length) * 4); raf = requestAnimationFrame(tick); };
      tick();
      meter = { stream, stop: () => { cancelAnimationFrame(raf); stream.getTracks().forEach((t) => t.stop()); ac.close(); } };
      return stream;
    } catch { return null; }
  }
  async function listen() {
    if (listening) return stopListening(true);
    stopSpeaking();
    if (status.speech?.mode === 'local' && bridge.transcribe && window.MediaRecorder) return recordLocal();
    if (!SR) { setStateText('This browser has no speech recognition. Use Chrome or Edge, or type.'); return; }
    rec = new SR(); rec.lang = navigator.language || 'en-US'; rec.interimResults = true; rec.continuous = false;
    let finalText = '';
    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) { const r = e.results[i]; if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript; }
      $('input').value = (finalText + interim).trim(); autosize();
    };
    rec.onend = () => { const text = finalText.trim(); stopListening(false); if (text) { $('input').value = ''; autosize(); send(text); } };
    rec.onerror = (e) => { stopListening(false); if (e.error !== 'no-speech' && e.error !== 'aborted') setStateText(`Mic error: ${e.error}`); };
    listening = true; $('mic').classList.add('live'); setState('listening', 1, 'Listening…');
    startMeter(); rec.start();
  }
  let recorder = null;
  async function recordLocal() {
    const stream = await startMeter();
    if (!stream) { setStateText('Microphone permission denied.'); return; }
    const chunks = []; recorder = new MediaRecorder(stream);
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.onstop = async () => {
      setState('thinking', 1, 'Transcribing (Whisper)…');
      try { const text = await bridge.transcribe(new Blob(chunks, { type: recorder.mimeType })); if (text) send(text); else setState('idle'); }
      catch (e) { setStateText(`Whisper error: ${e.message}`); setState('idle'); }
    };
    listening = true; $('mic').classList.add('live'); setState('listening', 1, 'Listening… click again to stop');
    recorder.start();
  }
  function stopListening(manual) {
    listening = false; $('mic').classList.remove('live');
    meter?.stop(); meter = null;
    if (recorder?.state === 'recording') { recorder.stop(); return; }
    if (manual) rec?.stop();
    if (window.Orb?.state === 'listening') setState('idle');
  }
  $('mic').onclick = listen;
  $('core').onclick = () => (window.Orb?.state === 'speaking' ? stopSpeaking() : listen());

  // Wake word: keeps listening; anything starting with "Jarvis" (or "hey Jarvis") is sent.
  let wake = null;
  $('wakeBtn').onclick = () => {
    if (!SR) { setStateText('Wake word needs Chrome or Edge.'); return; }
    if (wake) { wake.stop(); wake = null; $('wakeBtn').setAttribute('aria-pressed', 'false'); $('wakeBtn').textContent = 'Wake word off'; return; }
    wake = new SR(); wake.continuous = true; wake.interimResults = false; wake.lang = navigator.language || 'en-US';
    const name = (status.name || 'Jarvis').toLowerCase();
    wake.onresult = (e) => {
      const said = e.results[e.results.length - 1][0].transcript.trim();
      const m = new RegExp(`^(?:hey |ok |okay )?${name}[,.!]?\\s*(.*)$`, 'i').exec(said);
      if (m && m[1]) send(m[1]); else if (m) setState('listening', 1, 'Yes?');
    };
    wake.onend = () => { if (wake) try { wake.start(); } catch { /* restarting */ } };
    wake.start();
    $('wakeBtn').setAttribute('aria-pressed', 'true'); $('wakeBtn').textContent = 'Wake word on';
    setStateText(`Say "${status.name || 'Jarvis'}, …" any time.`);
  };

  // ---------- Composer ----------
  const input = $('input');
  function autosize() { input.style.height = 'auto'; input.style.height = `${Math.min(160, input.scrollHeight)}px`; }
  input.addEventListener('input', autosize);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('composer').requestSubmit(); } });
  $('composer').addEventListener('submit', (e) => { e.preventDefault(); const t = input.value; input.value = ''; autosize(); send(t); });
  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !e.repeat && !e.target.closest('input,textarea,button,[contenteditable]') && !$('reader').open) { e.preventDefault(); listen(); }
    if (e.key === 'Escape') stopSpeaking();
  });

  // ---------- Helpers ----------
  function prettyModel(id = '') { const m = /claude-(\w+)-(\d+)(?:-(\d+))?/.exec(id); return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}` : id; }
  function shorten(s, n) { s = String(s || ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; }
  function ago(ms) {
    if (!ms) return '';
    const s = Math.round((Date.now() - ms) / 1000);
    if (s < 60) return 'just now'; if (s < 3600) return `${Math.round(s / 60)} min ago`; if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    return new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric' });
  }

  // ---------- Start ----------
  async function boot() {
    renderVoice();
    try {
      const ctl = new AbortController(); setTimeout(() => ctl.abort(), 2500);
      const res = await fetch('/api/status', { headers: headers(), signal: ctl.signal });
      if (res.status === 401) {
        $('banner').textContent = 'This Bridge needs a token. Open the HUD as http://127.0.0.1:7777/?token=YOUR_TOKEN';
        $('banner').classList.add('show');
      }
      if (!res.ok) throw new Error(String(res.status));
      status = await res.json();
      connectEvents();
    } catch {
      bridge = window.createDemoBridge(onEvent);
      status = await bridge.status();
      $('bridgeDot').className = 'dot';
      if (!$('banner').classList.contains('show')) {
        $('banner').textContent = 'Demo mode: your Bridge isn\'t running, so this shows sample data. Start it with "npm start" and open http://127.0.0.1:7777';
        $('banner').classList.add('show');
      }
    }
    renderStatus();
    await refresh();
    for (const c of (dash.conversation || []).slice(-6)) {
      const id = `h${Math.random()}`; const b = bubbleFor(id, c.user, SOURCE);
      b.meta.innerHTML = '<span class="tier t0">earlier today</span>'; b.body.textContent = c.reply; b.done = true;
    }
    const running = (dash.jobs || []).find((j) => j.status === 'running');
    if (running) openJobTab(running.id, { focus: activeTab === 'jobs' });
    if (!dash.conversation?.length) system(`Hello. I'm ${status.name || 'Jarvis'}. Ask me anything — "explain inflation simply", "what's the weather tomorrow?", "plan a weekend in Lisbon", "18% tip on 64", "remember that I'm vegetarian" — or click a skill on the left.`);
    setState('idle');
  }
  boot();
}
