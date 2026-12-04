// Tier 1: rules + saved data. No AI, answers instantly, costs nothing.
import { localDate, localTime } from '../vault.js';
import { listPacks, addPack } from '../packs.js';

const HELP = `Ask me anything — here's a taste:
• Instant (no AI): "what are my priorities?", "add task: renew passport", "done: passport", "remember that Priya is allergic to peanuts", "what do you know about me?", "18% tip on 64", "what's on today?", "search: insurance", "list skills".
• Quick answers: "explain inflation simply", "what's the weather in Chennai tomorrow?", "who won the match last night?", "give me 5 dinner ideas with paneer", "translate 'thank you' into Japanese".
• Real work in the background: "plan a 4-day trip to Lisbon", "make me a 4-week workout plan", "teach me the basics of investing", "help me decide: rent or buy", "summarize https://…", "research the best laptop under $1000".
• More skills: "list packs", then "add the student pack".
Force a tier by starting with /quick or /deep.`;

export function handleTier1(r, { vault, jobs, cfg, setEngine, packsDir }) {
  const arg = (r.args || [])[0]?.trim();
  switch (r.intent) {
    case 'help':
      return { reply: HELP, speak: 'Here is what I can do. Details are on screen.' };

    case 'time': {
      const now = new Date();
      const reply = `It's ${now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} on ${now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}.`;
      return { reply };
    }

    case 'priorities': {
      const p = vault.priorities();
      if (!p.length) return { reply: 'You have no priorities saved yet. Say "my priorities are: first; second; third".' };
      return {
        reply: `Your priorities:\n${p.map((x, i) => `${i + 1}. ${x}`).join('\n')}`,
        speak: `You have ${p.length} priorities. First: ${p[0]}.${p[1] ? ` Then: ${p[1]}.` : ''}`,
        data: { priorities: p },
      };
    }

    case 'set_priorities': {
      const items = arg.split(/;|\n|,(?=\s*[A-Z0-9])|\s+then\s+/).map((s) => s.trim().replace(/^\d+[.)]\s*/, '')).filter(Boolean);
      vault.setPriorities(items);
      vault.addToDaily('Log', `${localTime()} priorities updated`);
      return { reply: `Saved ${items.length} priorities:\n${items.map((x, i) => `${i + 1}. ${x}`).join('\n')}`, changed: ['priorities'] };
    }

    case 'add_task': {
      vault.addTask(arg);
      vault.addToDaily('Log', `${localTime()} task added: ${arg}`);
      return { reply: `Added to your tasks: "${arg}".`, changed: ['tasks'] };
    }

    case 'complete_task': {
      const hit = vault.completeTask(arg);
      if (!hit) return { reply: `I couldn't find an open task matching "${arg}".` };
      vault.addToDaily('Log', `${localTime()} done: ${hit.text}`);
      const left = vault.tasks().filter((t) => !t.done).length;
      return { reply: `Nice. Ticked off "${hit.text}". ${left} open task${left === 1 ? '' : 's'} left.`, changed: ['tasks'] };
    }

    case 'tasks': {
      const open = vault.tasks().filter((t) => !t.done);
      if (!open.length) return { reply: 'Your task list is clear.' };
      return {
        reply: `You have ${open.length} open task${open.length === 1 ? '' : 's'}:\n${open.map((t) => `☐ ${t.text}`).join('\n')}`,
        speak: `You have ${open.length} open tasks. Top of the list: ${open[0].text}.`,
      };
    }

    case 'note': {
      vault.addToDaily('Notes', `${localTime()} ${arg}`);
      return { reply: `Noted in today's daily note.`, changed: ['today'] };
    }

    case 'remember': {
      const f = vault.addFact(arg);
      if (!f) return { reply: 'What should I remember?' };
      if (f.duplicate) return { reply: `I already know that: "${f.text}".` };
      return { reply: `Got it. I'll remember: "${f.text}".`, speak: 'Got it. I will remember that.', changed: ['facts'] };
    }

    case 'about_me': {
      const facts = vault.facts();
      const profile = vault.read('Memory/Profile.md').split('\n')
        .filter((l) => /^\s*-\s+\S/.test(l) && !/\((?:e\.g\.|what |city|job|the things)/i.test(l)).slice(0, 8);
      if (!facts.length && !profile.length) return { reply: 'I don\'t know much about you yet. Fill in your Profile, or tell me things: "remember that I\'m vegetarian".' };
      return {
        reply: [
          profile.length ? `From your profile:\n${profile.map((l) => l.trim()).join('\n')}` : '',
          facts.length ? `Things you asked me to remember:\n${facts.map((f) => `• ${f.text}`).join('\n')}` : 'You haven\'t asked me to remember anything yet.',
          'Say "forget …" to remove something.',
        ].filter(Boolean).join('\n\n'),
        speak: facts.length ? `I remember ${facts.length} thing${facts.length === 1 ? '' : 's'} you told me, plus your profile. They're on screen.` : 'Your profile is on screen.',
      };
    }

    case 'forget': {
      const gone = vault.removeFact(arg);
      if (!gone.length) return { reply: `I don't have anything saved about "${arg}".` };
      return { reply: `Forgotten:\n${gone.map((f) => `• ${f.text}`).join('\n')}`, speak: `Done. I forgot ${gone.length === 1 ? 'that' : `${gone.length} things`}.`, changed: ['facts'] };
    }

    case 'calc':
      return { reply: r.calc.text };

    case 'packs': {
      const packs = listPacks(packsDir);
      if (!packs.length) return { reply: 'No skill packs found in the skill-packs folder.' };
      const have = new Set(vault.skills().map((s) => s.id));
      return {
        reply: `Skill packs you can add:\n${packs.map((p) => `• ${p.name}${p.files.every((f) => have.has(f.replace(/\.md$/, ''))) ? ' (added)' : ''} — ${p.skills.join(', ')}`).join('\n')}\nSay "add the ${packs[0].name} pack".`,
        speak: `There are ${packs.length} skill packs. They're on screen.`,
      };
    }

    case 'add_pack': {
      const res = addPack(vault, arg, packsDir);
      if (!res) return { reply: `I couldn't find a pack called "${arg}". Say "list packs" to see them.` };
      if (!res.added.length) return { reply: `You already have every skill in the ${res.pack} pack.` };
      return { reply: `Added the ${res.pack} pack: ${res.added.join(', ')}.${res.skipped.length ? ` (Kept your own ${res.skipped.join(', ')}.)` : ''} Say "list skills" to see them.`, changed: ['skills'] };
    }

    case 'today': {
      const p = vault.priorities().slice(0, 3);
      const open = vault.tasks().filter((t) => !t.done);
      const recent = jobs.list().filter((j) => j.status === 'running').length;
      const date = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
      const lines = [
        `Today is ${date}.`,
        p.length ? `Top priorities: ${p.join(' · ')}` : 'No priorities saved.',
        open.length ? `Open tasks (${open.length}): ${open.slice(0, 5).map((t) => t.text).join(' · ')}` : 'No open tasks.',
        recent ? `${recent} background job${recent === 1 ? '' : 's'} running.` : '',
        `Daily note: ${vault.ensureDaily()}`,
      ].filter(Boolean);
      return { reply: lines.join('\n'), speak: lines.slice(0, 3).join(' ') };
    }

    case 'search': {
      const hits = vault.search(arg);
      if (!hits.length) return { reply: `Nothing in your vault mentions "${arg}".` };
      return {
        reply: `Found ${hits.length} note${hits.length === 1 ? '' : 's'} for "${arg}":\n${hits.map((h) => `• ${h.path} — …${h.snippet}…`).join('\n')}`,
        speak: `I found ${hits.length} notes. The best match is ${hits[0].path.replace(/\.md$/, '')}.`,
        data: { hits },
      };
    }

    case 'jobs': {
      const list = jobs.list().slice(0, 8);
      if (!list.length) return { reply: 'No background jobs yet.' };
      return { reply: list.map((j) => `${icon(j.status)} ${j.title} — ${j.status}${j.report ? ` → ${j.report}` : ''}`).join('\n') };
    }

    case 'engine': {
      const engine = arg.toLowerCase();
      setEngine(engine);
      return { reply: `Done. Background work now runs on ${engine === 'codex' ? 'Codex' : 'Claude Code'}.`, changed: ['status'] };
    }

    case 'skills': {
      const skills = vault.skills();
      if (!skills.length) return { reply: 'No skills yet. Add a markdown file to the Skills folder of your vault.' };
      return { reply: `Skills I can run:\n${skills.map((s) => `• ${s.id} — ${s.description}`).join('\n')}\nSay "run <skill>" to start one.` };
    }

    case 'last_report': {
      const last = vault.list('Reports')[0];
      if (!last) return { reply: 'No reports yet.' };
      const body = vault.read(last.path).replace(/^---[\s\S]*?---\s*/, '');
      return { reply: `Latest report: ${last.path}\n\n${body.slice(0, 1500)}${body.length > 1500 ? '\n…' : ''}`, speak: `Your latest report is ${last.name}. It's on screen.`, data: { open: last.path } };
    }

    case 'receipts': {
      const rs = vault.receipts();
      if (!rs.length) return { reply: 'Nothing logged yet today.' };
      const by = [1, 2, 3].map((t) => rs.filter((r) => r.tier === t).length);
      return { reply: `Today I handled ${rs.length} request${rs.length === 1 ? '' : 's'}: ${by[0]} instant, ${by[1]} quick, ${by[2]} background.\n${rs.slice(-8).map((r) => `${r.time} · tier ${r.tier} · ${r.text}`).join('\n')}\nFull log: Receipts/${localDate()}.md` };
    }

    default:
      return { reply: HELP };
  }
}

function icon(s) { return { running: '⏳', queued: '🕒', done: '✅', failed: '❌', cancelled: '⏹' }[s] || '•'; }
