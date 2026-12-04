// The one place Jarvis talks to Claude through the API.
//   quick()    Tier 2: Claude Haiku 5.5, streamed, low effort — fast, cheap answers.
//   classify() the router's tie-breaker: which tier should handle this?
//              With no API key, quick() runs through the Claude Code CLI instead (your Claude plan).
//   deep()     Tier 3 fallback when neither Claude Code nor Codex is installed:
//              Claude Opus 5.5 with web search, streamed, with server-side fallback on refusal.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import Anthropic from '@anthropic-ai/sdk';
import { findCommand } from './util.js';

export class LLM {
  constructor(cfg, { client } = {}) {
    this.cfg = cfg;
    this._client = client || null;
  }

  // True when an API credential is set up: a key, a token, or an `ant auth login` profile.
  get hasApi() {
    if (this._client) return true;
    if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return true;
    return fs.existsSync(path.join(os.homedir(), '.config', 'anthropic'));
  }
  // The Claude Code CLI, used for quick answers when there is no API key.
  get cliPath() {
    if (this.cfg.quickViaCli === false) return null;
    return findCommand(this.cfg.tier3?.claudeCommand || 'claude');
  }
  get backend() { return this.hasApi ? 'api' : this.cliPath ? 'cli' : null; }
  get available() { return this.backend !== null; }

  get client() {
    if (!this._client) this._client = new Anthropic();
    return this._client;
  }

  // Stream a short answer. onText receives each piece of text as it arrives.
  // web: true lets the model search the web first (weather, prices, scores, "latest …").
  async quick({ system, messages, onText, signal, web = false }) {
    if (!this.hasApi && this.cliPath) return this.quickViaCli({ system, messages, onText, signal, web });
    const base = {
      model: this.cfg.models.quick,
      max_tokens: 4000,
      output_config: { effort: 'low' },
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
    };
    const run = async (tools) => {
      const convo = [...messages];
      let out = '';
      // pause_turn: the server paused its search loop; send the turn back to let it finish.
      for (let round = 0; round < 3; round++) {
        const stream = this.client.messages.stream({ ...base, ...(tools ? { tools } : {}), messages: convo }, { signal });
        if (onText) stream.on('text', (delta) => onText(delta));
        const msg = await stream.finalMessage();
        if (msg.stop_reason === 'refusal') throw new Error('Claude declined to answer that one.');
        out += textOf(msg);
        if (msg.stop_reason !== 'pause_turn') break;
        convo.push({ role: 'assistant', content: msg.content });
      }
      return out.trim();
    };
    if (!web) return run(null);
    try {
      return await run([{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }]);
    } catch (e) {
      // Web search not enabled for this account or model: answer without it.
      if (e?.status === 400 || e?.status === 403) return run(null);
      throw e;
    }
  }

  // Claude Code in print mode with no tools: about 2 seconds, streams text as it arrives.
  quickViaCli({ system, messages, onText, signal, web = false }) {
    const history = messages.slice(0, -1).map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`).join('\n\n');
    const last = messages[messages.length - 1]?.content || '';
    const prompt = history ? `<earlier_conversation>\n${history}\n</earlier_conversation>\n\n${last}` : last;
    const tools = web ? ['--tools', 'WebSearch,WebFetch', '--allowedTools', 'WebSearch,WebFetch'] : ['--tools', ''];
    const args = ['-p', prompt, '--model', this.cfg.models.quick, ...tools, '--strict-mcp-config', '--system-prompt', system,
      '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--no-session-persistence'];
    return new Promise((resolve, reject) => {
      const child = spawn(this.cliPath, args, { cwd: os.tmpdir(), env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
      signal?.addEventListener('abort', () => child.kill('SIGTERM'));
      let buf = ''; let text = ''; let result = null; let err = '';
      child.stdout.on('data', (chunk) => {
        buf += chunk;
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
          let ev; try { ev = JSON.parse(line); } catch { continue; }
          const d = ev.type === 'stream_event' && ev.event?.type === 'content_block_delta' && ev.event.delta?.type === 'text_delta' ? ev.event.delta.text : null;
          if (d) { text += d; onText?.(d); }
          // A new assistant message after a web search: keep the pieces apart.
          if (ev.type === 'stream_event' && ev.event?.type === 'message_start' && text && !/\s$/.test(text)) { text += '\n\n'; onText?.('\n\n'); }
          if (ev.type === 'result') { result = ev; }
        }
      });
      child.stderr.on('data', (d) => { err += d; });
      child.on('error', reject);
      child.on('close', (code) => {
        if (result?.is_error) return reject(new Error(String(result.result || 'Claude Code reported an error')));
        if (code !== 0 && !text) return reject(new Error(`Claude Code exited with code ${code}: ${err.slice(-300)}`));
        // With web search the stream also holds "let me look that up" chatter; the result is just the answer.
        resolve(((web && result?.result) || text || result?.result || '').trim());
      });
    });
  }

  // Ask the small model to pick a tier. Returns { tier, reason, skill } or null if unsure.
  // Only over the API: through the CLI it would add seconds to every unclear request.
  async classify(text, skills = []) {
    if (!this.hasApi) return null;
    const skillList = skills.map((s) => `- ${s.id}: ${s.description}`).join('\n') || '(none)';
    const msg = await this.client.messages.create({
      model: this.cfg.models.router,
      max_tokens: 300,
      output_config: { effort: 'low' },
      system: `You route requests for a personal assistant to one of three tiers.
Tier 1: answered from the user's saved notes, tasks and priorities with no AI (lookups, adding/ticking tasks, saving a note).
Tier 2: a quick answer a fast model can give in one go, on any topic (explain, advise, define, summarize, draft a short message, today's news, weather, prices, scores — it can do a quick web search).
Tier 3: real work that takes minutes: research across many sources, writing a report or document, multi-step jobs, using email/calendar/drive, or running one of the saved skills.
Saved skills:
${skillList}
Reply with only a JSON object: {"tier": 1|2|3, "reason": "<6 words>", "skill": "<skill id or null>"}`,
      messages: [{ role: 'user', content: text }],
    });
    const raw = textOf(msg);
    const m = /\{[\s\S]*\}/.exec(raw);
    if (!m) return null;
    try {
      const j = JSON.parse(m[0]);
      const tier = Number(j.tier);
      if (![1, 2, 3].includes(tier)) return null;
      const skill = skills.some((s) => s.id === j.skill) ? j.skill : null;
      return { tier, reason: String(j.reason || 'model decided').slice(0, 60), skill };
    } catch { return null; }
  }

  // Long-form work with web search. Streams text; returns the final report text.
  async deep({ system, prompt, onText, onStatus, signal }) {
    const messages = [{ role: 'user', content: prompt }];
    let full = '';
    // pause_turn: the server paused a long tool loop; send the conversation back to continue.
    for (let round = 0; round < 6; round++) {
      const stream = this.client.beta.messages.stream({
        model: this.cfg.models.deep,
        max_tokens: 64000,
        thinking: { type: 'adaptive', display: 'summarized' },
        output_config: { effort: 'high' },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system,
        tools: [
          { type: 'web_search_20260209', name: 'web_search', max_uses: 8 },
          { type: 'web_fetch_20260209', name: 'web_fetch', max_uses: 8 },
        ],
        messages,
      }, { signal });
      stream.on('text', (d) => { full += d; onText?.(d); });
      stream.on('contentBlock', (b) => {
        if (b.type === 'server_tool_use') onStatus?.(`${b.name === 'web_search' ? '🔎 searching' : '📄 reading'}: ${b.input?.query || b.input?.url || ''}`);
      });
      const msg = await stream.finalMessage();
      if (msg.stop_reason === 'refusal') throw new Error('Claude declined this request.');
      if (msg.stop_reason !== 'pause_turn') break;
      messages.push({ role: 'assistant', content: msg.content });
    }
    return full;
  }
}

export function textOf(msg) {
  return (msg?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
}
