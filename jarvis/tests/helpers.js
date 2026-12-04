import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { DEFAULTS, ROOT } from '../bridge/config.js';
import { Vault } from '../bridge/vault.js';

export function tmpVault() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-test-'));
  return new Vault(dir, { templateDir: path.join(ROOT, 'vault-template') }).ensure();
}

export function testConfig(vault, extra = {}) {
  return structuredClone({
    ...DEFAULTS,
    vaultPath: vault.root,
    configFile: path.join(vault.root, '.jarvis', 'config.json'),
    tier3: { ...DEFAULTS.tier3, claudeCommand: '/nonexistent/claude', codexCommand: '/nonexistent/codex', timeoutMinutes: 1 },
    news: { feeds: [] },
    ...extra,
  });
}

// A stand-in for the Claude API: streams "Hel" + "lo" and records what it was asked.
export function fakeLLM({ available = true, reply = 'Hello', classify = null } = {}) {
  const calls = [];
  return {
    calls,
    available, hasApi: available, backend: available ? 'api' : null,
    classify: async (text) => { calls.push(['classify', text]); return classify; },
    quick: async ({ system, messages, onText, web }) => { calls.push(['quick', messages.at(-1).content, system, !!web]); onText?.(reply.slice(0, 3)); onText?.(reply.slice(3)); return reply; },
    deep: async ({ prompt, onText, onStatus }) => { calls.push(['deep', prompt]); onStatus?.('🔎 searching: x'); onText?.('# Report\n\nThe answer is 42.\n'); return '# Report\n\nThe answer is 42.\n'; },
  };
}

// A stand-in for spawning Claude Code: prints the given stream-json lines, then exits.
export function fakeSpawn(lines, { code = 0, delay = 5 } = {}) {
  const calls = [];
  const fn = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    const child = new EventEmitter();
    child.stdout = new PassThrough(); child.stderr = new PassThrough();
    let killed = false;
    child.kill = () => { killed = true; setTimeout(() => child.emit('close', 143), 1); };
    setTimeout(() => {
      if (killed) return;
      for (const l of lines) child.stdout.write(`${typeof l === 'string' ? l : JSON.stringify(l)}\n`);
      setTimeout(() => { if (!killed) child.emit('close', code); }, delay);
    }, delay);
    return child;
  };
  fn.calls = calls;
  return fn;
}

export const waitFor = async (pred, ms = 3000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await pred()) return true; await new Promise((r) => setTimeout(r, 10)); }
  throw new Error('timed out waiting');
};
