// Demo mode: used when the HUD can't reach your Bridge (for example, when you open it as a
// preview). It imitates the Bridge with sample data so every part of the screen can be tried.
(function () {
  const SAMPLE_REPORT = `# 4 days in Lisbon

**Summary.** Base yourself in Baixa or Chiado so most sights are walkable, buy a 72-hour Lisboa Card for trams and museums, and keep day 3 for Sintra. Late May is ideal: about 24°C, before the summer crowds.

## Plan
| Day | Morning | Afternoon | Evening |
|---|---|---|---|
| 1 | Alfama walk, São Jorge castle | Tram 28, Graça viewpoint | Fado dinner in Alfama |
| 2 | Belém tower and monastery | Pastéis de Belém, MAAT | Sunset at Miradouro de Santa Catarina |
| 3 | Train to Sintra, Pena Palace | Quinta da Regaleira | Back to Lisbon, Time Out Market |
| 4 | LX Factory | Cais do Sodré riverside | Bairro Alto |

## Budget (per person)
- Stay: €110 a night in a central guesthouse
- Food: about €45 a day
- Transport and sights: Lisboa Card €42, Sintra tickets €30

## Tips
1. Book Pena Palace tickets online; the first slot avoids queues
2. Wear grippy shoes: the cobbles are slippery
3. Vegetarian picks near your stay: Ao 26, Jardim das Cerejas

*Sample report shown in demo mode.*`;

  window.createDemoBridge = function (emit) {
    const state = {
      engine: 'claude',
      priorities: ['Look after my health (sleep, move every day)', 'Make progress on my main goal this month', 'Time with family and friends'],
      tasks: [
        { line: 2, done: false, text: 'Fill in my Profile page in Notion so Jarvis knows me' },
        { line: 3, done: false, text: 'Book the dentist' },
        { line: 4, done: false, text: 'Renew car insurance before the 20th' },
        { line: 5, done: true, text: 'Buy a birthday gift for Meera ✅' },
      ],
      facts: [
        { text: "I'm vegetarian", added: '2026-11-28' },
        { text: 'Priya is allergic to peanuts', added: '2026-11-30' },
        { text: 'My passport expires in March 2027', added: '2026-12-02' },
      ],
      skills: [
        ['morning-brief', 'Morning brief', 'Plan for today from your priorities, tasks and calendar'],
        ['trip-planner', 'Trip planner', 'A day-by-day itinerary with budget, bookings and tips'],
        ['meal-planner', 'Meal planner', 'A week of meals that fit your diet, plus a shopping list'],
        ['workout-plan', 'Workout plan', 'A training plan for your goal, level and equipment'],
        ['learn-anything', 'Learn anything', 'A crash course: key ideas, a study plan and a quiz'],
        ['decide', 'Help me decide', 'Weigh up options with pros, cons and a recommendation'],
        ['budget-check', 'Budget check', 'Make sense of your spending and find savings'],
        ['write-anything', 'Write anything', 'Emails, letters, posts and speeches in your voice'],
        ['deep-research', 'Deep research', 'A sourced report on any topic'],
      ].map(([id, name, description]) => ({ id, name, description, triggers: [], tier: 3 })),
      jobs: [{ id: 'demo1', title: 'Trip planner', status: 'done', worker: 'claude', report: 'Reports/sample-lisbon-trip.md', createdAt: Date.now() - 3600e3, startedAt: Date.now() - 3600e3, endedAt: Date.now() - 3300e3, summary: 'Base in Baixa or Chiado and keep day 3 for Sintra.' }],
      logs: { demo1: [['sys', '▶ Trip planner'], ['sys', 'worker: claude CLI · skill: trip-planner'], ['tool', '⚙ Read Memory/Profile.md'], ['tool', '⚙ WebSearch Lisbon weather late May'], ['tool', '⚙ WebSearch vegetarian restaurants Baixa Lisbon'], ['out', 'Building the day-by-day plan and budget…'], ['sys', '✔ saved Reports/sample-lisbon-trip.md']] },
      reports: [{ path: 'Reports/sample-lisbon-trip.md', name: 'sample-lisbon-trip', mtime: Date.now() - 3300e3, notionUrl: 'https://www.notion.so' }],
      receipts: [
        { time: '08:02', source: 'hud', tier: 1, reason: 'rule: priorities', engine: 'rules', ms: 4, ok: true, text: 'what are my priorities?' },
        { time: '08:05', source: 'notion', tier: 2, reason: 'needs up-to-date info · web search', engine: 'claude-haiku-5-5 + web', ms: 3410, ok: true, text: "what's the weather in Chennai tomorrow?" },
        { time: '08:07', source: 'hud', tier: 1, reason: 'rule: calculator', engine: 'rules', ms: 2, ok: true, text: '18% tip on 64' },
        { time: '08:11', source: 'hud', tier: 3, reason: 'skill: Trip planner', engine: 'claude', ms: 41, ok: true, text: 'plan a 4-day trip to Lisbon in May' },
      ],
      files: { 'Reports/sample-lisbon-trip.md': SAMPLE_REPORT },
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
        state.files[path] = SAMPLE_REPORT.replace('4 days in Lisbon', title);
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
      const calc = demoCalc(low);
      if (calc) { reason = 'rule: calculator'; reply = calc; }
      else if ((m = /^(?:please )?(?:remember|keep in mind)(?: that)?[:\s]+(.+)/i.exec(t))) { reason = 'rule: remember'; state.facts.push({ text: m[1].replace(/\.$/, ''), added: new Date().toISOString().slice(0, 10) }); reply = `Got it. I'll remember: "${m[1].replace(/\.$/, '')}".`; emit({ type: 'changed', what: ['facts'] }); }
      else if ((m = /^(?:please )?forget(?: that| about)?[:\s]+(.+)/i.exec(t))) { reason = 'rule: forget'; const q = m[1].toLowerCase(); const gone = state.facts.filter((f) => f.text.toLowerCase().includes(q)); state.facts = state.facts.filter((f) => !gone.includes(f)); reply = gone.length ? `Forgotten:\n${gone.map((f) => `• ${f.text}`).join('\n')}` : `I don't have anything saved about "${m[1]}".`; emit({ type: 'changed', what: ['facts'] }); }
      else if (/what do you (know|remember) about me/.test(low)) { reason = 'rule: about me'; reply = `Things you asked me to remember:\n${state.facts.map((f) => `• ${f.text}`).join('\n')}`; }
      else if (/priorit/.test(low)) { reason = 'rule: priorities'; reply = `Your priorities:\n${state.priorities.map((p, i) => `${i + 1}. ${p}`).join('\n')}`; }
      else if ((m = /^(?:add (?:a )?task|todo|remind me to)[:\s]+(.+)/i.exec(t))) { reason = 'rule: add task'; state.tasks.push({ line: 9 + n++, done: false, text: m[1] }); reply = `Added to your tasks: "${m[1]}".`; emit({ type: 'changed', what: ['tasks'] }); }
      else if ((m = /^(?:done|finished|tick off)[:\s]+(.+)/i.exec(t))) { reason = 'rule: complete task'; const hit = state.tasks.find((x) => !x.done && x.text.toLowerCase().includes(m[1].toLowerCase())); if (hit) hit.done = true; reply = hit ? `Ticked off "${hit.text}".` : `No open task matches "${m[1]}".`; emit({ type: 'changed', what: ['tasks'] }); }
      else if (/\btasks?\b|to-?do/.test(low)) { reason = 'rule: tasks'; const open = state.tasks.filter((x) => !x.done); reply = `You have ${open.length} open tasks:\n${open.map((x) => `☐ ${x.text}`).join('\n')}`; }
      else if (/\btime\b|\bdate\b/.test(low)) { reason = 'rule: time'; reply = `It's ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} on ${new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}.`; }
      else if ((m = /^(?:note|jot down)[:\s]+(.+)/i.exec(t))) { reason = 'rule: note'; reply = "Noted in today's daily note."; }
      else if (/^help|what can you do/.test(low)) { reason = 'rule: help'; reply = 'Ask me anything. Try: "explain inflation simply", "what\'s the weather tomorrow?", "18% tip on 64", "remember that I\'m vegetarian", "plan a 4-day trip to Lisbon", or "make me a workout plan".'; }
      else if (/research|report|plan (a|my|me)|itinerary|run |prep me|workout|meal plan|teach me|help me decide|budget|analy[sz]e|write (a|me)|https?:/.test(low)) {
        tier = 3; const skill = state.skills.find((s) => low.includes(s.id) || low.includes(s.id.replace(/-/g, ' ')) || low.includes(s.name.toLowerCase()))
          || (/trip|itinerary|travel/.test(low) && state.skills.find((s) => s.id === 'trip-planner')) || (/workout|training|fitness/.test(low) && state.skills.find((s) => s.id === 'workout-plan'))
          || (/meal|recipe|dinner/.test(low) && state.skills.find((s) => s.id === 'meal-planner')) || (/teach me|learn/.test(low) && state.skills.find((s) => s.id === 'learn-anything'))
          || (/decide/.test(low) && state.skills.find((s) => s.id === 'decide')) || (/budget|spending/.test(low) && state.skills.find((s) => s.id === 'budget-check'));
        reason = skill ? `skill: ${skill.name}` : 'sounds like real work';
        const job = startJob(skill ? skill.name : t.slice(0, 50), skill?.id); jobId = job.id;
        reply = `On it. I started "${job.title}" in a ${state.engine === 'codex' ? 'Codex' : 'Claude Code'} terminal. I'll tell you when the report is ready.`;
      } else {
        tier = 2;
        const fresh = /weather|forecast|price|stock|score|who won|latest|news|today|tonight|open now|near me/.test(low);
        reason = fresh ? 'needs up-to-date info · web search' : 'quick question';
        reply = fresh ? `(Demo mode.) Connected to your Bridge, Claude Haiku would search the web and answer "${t}" in a few seconds, with where the answer came from.`
          : `(Demo mode.) Connected to your Bridge, Claude Haiku would answer "${t}" here in a second or two, on any topic, using what it knows about you (your profile and the facts you asked it to remember).`;
      }
      emit({ type: 'route', id, source, tier, reason, mode: 'rules' });
      if (tier === 2) {
        for (const word of reply.split(/(?<= )/)) { await new Promise((r) => setTimeout(r, 25)); emit({ type: 'delta', id, source, delta: word }); }
      }
      state.receipts.push({ time: new Date().toTimeString().slice(0, 5), source, tier, reason, engine: tier === 3 ? state.engine : tier === 2 ? (reason.includes('web') ? 'claude-haiku-5-5 + web' : 'claude-haiku-5-5') : 'rules', ms: tier === 2 ? 1800 : 3, ok: true, text: t });
      const res = { id, source, text: t, tier, reason, reply, jobId, ok: true, speak: reply.replace(/\n/g, ' ').slice(0, 300) };
      emit({ type: 'reply', ...res });
      return res;
    }

    // A tiny calculator for the demo (the real one is bridge/calc.js).
    function demoCalc(q) {
      q = q.replace(/^(?:what(?:'s| is)|calculate)\s+/, '').replace(/[?$€£₹]/g, '').trim();
      let m;
      const f = (n) => Number(n.toFixed(2)).toLocaleString('en-US');
      if ((m = /^(\d+(?:\.\d+)?)\s*% tip on (\d+(?:\.\d+)?)$/.exec(q))) { const tip = m[2] * m[1] / 100; return `Tip at ${m[1]}% on ${m[2]} is ${f(tip)}, so ${f(+m[2] + tip)} in total.`; }
      if ((m = /^(\d+(?:\.\d+)?)\s*% of (\d+(?:\.\d+)?)$/.exec(q))) return `${m[1]}% of ${m[2]} is ${f(m[1] * m[2] / 100)}.`;
      if ((m = /^(-?\d+(?:\.\d+)?)\s*([+\-*/x×÷])\s*(-?\d+(?:\.\d+)?)$/.exec(q))) {
        const a = +m[1]; const b = +m[3]; const op = m[2];
        const v = op === '+' ? a + b : op === '-' ? a - b : /[*x×]/.test(op) ? a * b : a / b;
        return `${a} ${op.replace(/[*x]/, '×').replace('/', '÷')} ${b} = ${f(v)}`;
      }
      return null;
    }

    return {
      mode: 'demo',
      status: async () => status(),
      dashboard: async () => ({ status: status(), priorities: state.priorities, tasks: state.tasks, facts: state.facts, jobs: state.jobs.map((j) => ({ ...j })), receipts: state.receipts, reports: state.reports, skills: state.skills, conversation: [] }),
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
