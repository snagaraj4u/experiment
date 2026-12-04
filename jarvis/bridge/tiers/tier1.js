// Tier 1: rules + saved data. No AI, answers instantly, costs nothing.
import { localDate, localTime } from '../vault.js';

const HELP = `Here is what I can do:
• Instant (no AI): "what are my priorities?", "add task: renew passport", "done: passport", "what are my tasks?", "note: call the bank", "what's on today?", "search: test strategy", "jobs status", "switch to codex", "list skills".
• Quick answers: "summarize today's AI news", "explain contract testing", "draft a quick reply saying yes".
• Real work in the background: "research the best test automation frameworks for 2027", "run job-hunt-scan", "write a test strategy for a payments API".
Force a tier by starting with /quick or /deep.`;

export function handleTier1(r, { vault, jobs, cfg, setEngine }) {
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
