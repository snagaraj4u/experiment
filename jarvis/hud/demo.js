// Demo mode: used when the HUD can't reach your Bridge (for example, when you open it as a
// preview). It imitates the Bridge with sample data so every part of the screen can be tried.
(function () {
  const SAMPLE_REPORT = `# Test strategy: payments API

**Summary.** Risk sits in money movement and third-party callbacks, so the plan puts weight on API and contract tests, idempotency checks and a small set of end-to-end journeys. Automation starts with the refund and capture paths, which caused 4 of the last 6 escaped defects.

## Top risks
| Risk | Impact | Likelihood | Mitigation |
|---|---|---|---|
| Double charge on retry | High | Medium | Idempotency-key tests on every write endpoint |
| Webhook arrives out of order | High | High | Contract tests + replay harness |
| Currency rounding | Medium | Medium | Property-based tests on amounts |

## Test mix
- API and contract tests: about 70% of automated checks
- UI journeys: 8 critical flows only, run on every merge
- Exploratory sessions: one per sprint on new payment methods

## 30/60/90
1. **30 days:** contract tests for the 3 partner APIs, idempotency suite
2. **60 days:** flaky-test budget under 2%, quality gate in CI
3. **90 days:** performance baseline at 3x peak load

*Sample report shown in demo mode.*`;

  window.createDemoBridge = function (emit) {
    const state = {
      engine: 'claude',
      priorities: ['Land my next QA leadership role', 'Sharpen AI-in-testing skills (one experiment a week)', 'Keep interview stories and resume current'],
      tasks: [
        { line: 2, done: false, text: 'Fill in my Profile page in Notion so Jarvis knows me' },
        { line: 3, done: false, text: 'Prep STAR story on the regression-time win' },
        { line: 4, done: true, text: 'Update LinkedIn headline ✅' },
      ],
      skills: [
        ['morning-brief', 'Morning brief', 'Plan for today from your priorities, tasks and calendar'],
        ['job-hunt-scan', 'Job hunt scan', 'Fresh QA Manager / QE Lead openings, scored against your profile'],
        ['interview-prep', 'Interview prep', 'Company research, likely questions and your STAR stories'],
        ['test-strategy', 'Test strategy', 'A complete test strategy for a product or feature'],
        ['weekly-status-report', 'Weekly status report', 'Stakeholder-ready QA status from your notes'],
        ['ai-testing-digest', 'AI in testing digest', "This week's AI-in-testing news and one thing to try"],
      ].map(([id, name, description]) => ({ id, name, description, triggers: [], tier: 3 })),
      jobs: [{ id: 'demo1', title: 'Test strategy', status: 'done', worker: 'claude', report: 'Reports/sample-test-strategy.md', createdAt: Date.now() - 3600e3, startedAt: Date.now() - 3600e3, endedAt: Date.now() - 3300e3, summary: 'Risk sits in money movement and third-party callbacks.' }],
      logs: { demo1: [['sys', '▶ Test strategy'], ['sys', 'worker: claude CLI · skill: test-strategy'], ['tool', '⚙ Read Memory/Profile.md'], ['tool', '⚙ WebSearch idempotency testing payments API'], ['out', 'Drafting the risk table and test mix…'], ['sys', '✔ saved Reports/sample-test-strategy.md']] },
      reports: [{ path: 'Reports/sample-test-strategy.md', name: 'sample-test-strategy', mtime: Date.now() - 3300e3, notionUrl: 'https://www.notion.so' }],
      receipts: [
        { time: '08:02', source: 'hud', tier: 1, reason: 'rule: priorities', engine: 'rules', ms: 4, ok: true, text: 'what are my priorities?' },
        { time: '08:05', source: 'notion', tier: 2, reason: 'news roundup', engine: 'claude-haiku-5-5', ms: 2310, ok: true, text: "summarize today's AI news" },
        { time: '08:11', source: 'hud', tier: 3, reason: 'skill: Test strategy', engine: 'claude', ms: 41, ok: true, text: 'test strategy for our payments API' },
      ],
      files: { 'Reports/sample-test-strategy.md': SAMPLE_REPORT },
    };
    let n = 0;
    const status = () => ({ notion: { enabled: true, ok: true, home: 'https://www.notion.so', lastSync: new Date().toISOString() }, name: 'Jarvis', engine: state.engine, worker: state.engine, workers: { claude: true, codex: true, api: true }, llm: true, models: { quick: 'claude-haiku-5-5', deep: 'claude-opus-5-5' }, speech: { mode: 'browser' }, demo: true });

    function startJob(title, skill) {
      const id = `demo${++n + 1}`;
      const job = { id, title, status: 'running', worker: state.engine, createdAt: Date.now(), startedAt: Date.now(), skill };
      state.jobs.unshift(job); state.logs[id] = [];
      emit({ type: 'job', job: { ...job } });
      const steps = [['sys', `▶ ${title}`], ['sys', `worker: ${state.engine} CLI${skill ? ` · skill: ${skill}` : ''}`], ['tool', '⚙ Read Memory/Profile.md'], ['tool', '⚙ WebSearch latest sources'], ['tool', '⚙ WebFetch top 3 results'], ['out', 'Comparing findings and writing the report…'], ['out', 'Adding sources and a recommendation.']];
      steps.forEach(([kind, line], i) => setTimeout(() => { state.logs[id].push([kind, line]); emit({ type: 'log', id, kind, line }); }, 700 * (i + 1)));
      setTimeout(() => {
        const path = `Reports/demo-${id}.md`;
        state.files[path] = SAMPLE_REPORT.replace('Test strategy: payments API', title);
        state.reports.unshift({ path, name: path.slice(8, -3), mtime: Date.now() });
        Object.assign(job, { status: 'done', endedAt: Date.now(), report: path, summary: 'Sample report ready.' });
        state.logs[id].push(['sys', `✔ saved ${path}`]);
        emit({ type: 'log', id, kind: 'sys', line: `✔ saved ${path}` });
        emit({ type: 'job', job: { ...job } });
        emit({ type: 'finished', job: { ...job }, speak: `Your ${title} report is ready.` });
        emit({ type: 'changed', what: ['reports', 'jobs'] });
      }, 700 * (steps.length + 2));
      return job;
    }

    async function ask(text, source) {
      const id = `d${Date.now()}`;
      const t = text.trim(); const low = t.toLowerCase();
      emit({ type: 'heard', id, source, text: t });
      let tier = 1; let reason = ''; let reply = ''; let jobId;
      let m;
      if (/priorit/.test(low)) { reason = 'rule: priorities'; reply = `Your priorities:\n${state.priorities.map((p, i) => `${i + 1}. ${p}`).join('\n')}`; }
      else if ((m = /^(?:add (?:a )?task|todo|remind me to)[:\s]+(.+)/i.exec(t))) { reason = 'rule: add task'; state.tasks.push({ line: 9 + n++, done: false, text: m[1] }); reply = `Added to your tasks: "${m[1]}".`; emit({ type: 'changed', what: ['tasks'] }); }
      else if ((m = /^(?:done|finished|tick off)[:\s]+(.+)/i.exec(t))) { reason = 'rule: complete task'; const hit = state.tasks.find((x) => !x.done && x.text.toLowerCase().includes(m[1].toLowerCase())); if (hit) hit.done = true; reply = hit ? `Ticked off "${hit.text}".` : `No open task matches "${m[1]}".`; emit({ type: 'changed', what: ['tasks'] }); }
      else if (/\btasks?\b|to-?do/.test(low)) { reason = 'rule: tasks'; const open = state.tasks.filter((x) => !x.done); reply = `You have ${open.length} open tasks:\n${open.map((x) => `☐ ${x.text}`).join('\n')}`; }
      else if (/\btime\b|\bdate\b/.test(low)) { reason = 'rule: time'; reply = `It's ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} on ${new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}.`; }
      else if ((m = /^(?:note|remember)[:\s]+(.+)/i.exec(t))) { reason = 'rule: note'; reply = "Noted in today's daily note."; }
      else if (/^help|what can you do/.test(low)) { reason = 'rule: help'; reply = 'Try: "what are my priorities?", "add task: call recruiter", "summarize today\'s AI news", or "research the best AI test tools".'; }
      else if (/research|report|strategy|run |prep me|job hunt|analy[sz]e|write (a|me)/.test(low)) {
        tier = 3; const skill = state.skills.find((s) => low.includes(s.id) || low.includes(s.id.replace(/-/g, ' ')) || low.includes(s.name.toLowerCase()));
        reason = skill ? `skill: ${skill.name}` : 'sounds like real work';
        const job = startJob(skill ? skill.name : t.slice(0, 50), skill?.id); jobId = job.id;
        reply = `On it. I started "${job.title}" in a ${state.engine === 'codex' ? 'Codex' : 'Claude Code'} terminal. I'll tell you when the report is ready.`;
      } else {
        tier = 2; reason = 'quick question';
        reply = `(Demo mode.) Connected to your Bridge, Claude Haiku would answer "${t}" here in a second or two, using your profile and priorities from the vault.`;
      }
      emit({ type: 'route', id, source, tier, reason, mode: 'rules' });
      if (tier === 2) {
        for (const word of reply.split(/(?<= )/)) { await new Promise((r) => setTimeout(r, 25)); emit({ type: 'delta', id, source, delta: word }); }
      }
      state.receipts.push({ time: new Date().toTimeString().slice(0, 5), source, tier, reason, engine: tier === 3 ? state.engine : tier === 2 ? 'claude-haiku-5-5' : 'rules', ms: tier === 2 ? 1800 : 3, ok: true, text: t });
      const res = { id, source, text: t, tier, reason, reply, jobId, ok: true, speak: reply.replace(/\n/g, ' ').slice(0, 300) };
      emit({ type: 'reply', ...res });
      return res;
    }

    return {
      mode: 'demo',
      status: async () => status(),
      dashboard: async () => ({ status: status(), priorities: state.priorities, tasks: state.tasks, jobs: state.jobs.map((j) => ({ ...j })), receipts: state.receipts, reports: state.reports, skills: state.skills, conversation: [] }),
      ask,
      setEngine: async (e) => { state.engine = e; return status(); },
      addTask: async (text) => { state.tasks.push({ line: 20 + n++, done: false, text }); },
      completeTask: async (text) => { const hit = state.tasks.find((x) => !x.done && x.text === text); if (hit) hit.done = true; },
      runSkill: async (skill) => { const s = state.skills.find((k) => k.id === skill); return startJob(s ? s.name : skill, skill); },
      cancelJob: async () => {},
      job: async (id) => ({ ...state.jobs.find((j) => j.id === id), log: (state.logs[id] || []).map(([kind, line]) => ({ kind, line })) }),
      file: async (path) => ({ path, text: state.files[path] || '# Not available in demo mode' }),
      transcribe: null, speak: null,
    };
  };
})();
