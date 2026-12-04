#!/usr/bin/env node
// jarvis setup            guided setup (asks a few questions, writes jarvis.config.json)
// jarvis doctor           checks everything and says what to fix
// jarvis ask "<text>"     talk to a running Bridge from the terminal
// jarvis install-obsidian <vault folder>   copies the Obsidian plugin into a vault
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { ROOT, loadConfig, DEFAULTS } from '../bridge/config.js';
import { findCommand } from '../bridge/util.js';

const C = { ok: (s) => `\x1b[36m✔\x1b[0m ${s}`, bad: (s) => `\x1b[35m✘\x1b[0m ${s}`, info: (s) => `\x1b[2m${s}\x1b[0m`, b: (s) => `\x1b[1m${s}\x1b[0m` };
const [, , cmd, ...rest] = process.argv;

const commands = { setup, doctor, ask, 'install-obsidian': installObsidian };
if (!commands[cmd]) {
  console.log(`Usage:\n  npm run setup        guided setup\n  npm run doctor       check everything\n  npm start            start Jarvis\n  node bin/jarvis.js ask "what are my priorities?"\n  node bin/jarvis.js install-obsidian "/path/to/your/vault"`);
  process.exit(cmd ? 1 : 0);
}
await commands[cmd](...rest);

async function setup() {
  const rl = readline.createInterface({ input: stdin, output: stdout });
  const q = async (question, def = '') => (await rl.question(`${question}${def ? C.info(` [${def}]`) : ''} `)).trim() || def;
  const yes = async (question, def = true) => /^y/i.test(await q(`${question} (y/n)`, def ? 'y' : 'n'));
  console.log(`\n${C.b('Jarvis setup')} — about a minute. Press Enter to accept the suggestion in [brackets].\n`);

  const cfgFile = path.join(ROOT, 'jarvis.config.json');
  const existing = fs.existsSync(cfgFile) ? JSON.parse(fs.readFileSync(cfgFile, 'utf8')) : {};
  const cfg = { ...existing };

  cfg.name = await q('1. What should your assistant be called?', existing.name || 'Jarvis');

  console.log(C.info('\n   Jarvis keeps its memory in a folder of markdown notes (a "vault").\n   If you already use Obsidian, you can point it at your existing vault; Jarvis only adds its own folders.'));
  cfg.vaultPath = path.resolve(ROOT, await q('2. Where should the vault live?', existing.vaultPath || './vault'));

  const claude = findCommand('claude'); const codex = findCommand('codex');
  console.log(`\n3. Background workers (Tier 3):`);
  console.log(claude ? C.ok('Claude Code found') : C.bad('Claude Code not found. Install: npm install -g @anthropic-ai/claude-code   then run: claude   once to sign in'));
  console.log(codex ? C.ok('Codex found') : C.info('  Codex not found (optional): npm install -g @openai/codex'));
  cfg.engine = codex && !claude ? 'codex' : (existing.engine || 'claude');
  if (claude && codex) cfg.engine = (await q('   Which should run background work by default? (claude/codex)', cfg.engine)).toLowerCase().startsWith('co') ? 'codex' : 'claude';

  console.log(`\n4. Quick answers (Tier 2) use Claude Haiku.`);
  const hasKey = process.env.ANTHROPIC_API_KEY || fs.existsSync(path.join(ROOT, '.env')) && /ANTHROPIC_API_KEY=/.test(fs.readFileSync(path.join(ROOT, '.env'), 'utf8'));
  if (hasKey) console.log(C.ok('An Anthropic API key is already set'));
  else {
    console.log(C.info(`   Without an API key, quick answers go through Claude Code (your Claude plan)${claude ? '' : ' — once it is installed'}.
   With a key they are faster, and unclear requests get routed by the model. The easiest way is: ant auth login
   (or create a key at https://platform.claude.com and paste it here).`));
    const key = await q('   Paste an Anthropic API key, or press Enter to skip:', '');
    if (key) {
      fs.writeFileSync(path.join(ROOT, '.env'), `ANTHROPIC_API_KEY=${key}\n`, { mode: 0o600 });
      console.log(C.ok('Saved to .env (only readable by you; never committed)'));
    }
  }

  console.log(`\n5. Voice`);
  console.log(C.info('   "browser" uses your browser\'s built-in voice: nothing to install, works in Chrome and Edge.\n   "local" uses Whisper and Kokoro servers you run yourself (better voice, works in Obsidian too).'));
  cfg.speech = { ...(existing.speech || {}), mode: (await q('   Speech mode (browser/local)', existing.speech?.mode || 'browser')).startsWith('l') ? 'local' : 'browser' };

  console.log(`\n6. Routines`);
  const schedules = [];
  if (await yes('   Run your morning brief automatically on weekdays?', true)) {
    schedules.push({ skill: 'morning-brief', at: await q('   At what time? (24h, HH:MM)', '07:30'), days: 'weekdays' });
  }
  if (await yes('   Run the AI-in-testing digest every Monday?', false)) schedules.push({ skill: 'ai-testing-digest', at: '08:00', days: 'mon' });
  if (await yes('   Run the job hunt scan on Monday, Wednesday and Friday?', false)) schedules.push({ skill: 'job-hunt-scan', at: '09:00', days: 'mon,wed,fri' });
  cfg.schedules = schedules;

  fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2) + '\n');
  console.log(C.ok(`\nSaved ${path.relative(process.cwd(), cfgFile) || cfgFile}`));

  if (await yes('\n7. Install the Obsidian plugin into this vault?', true)) installObsidian(cfg.vaultPath);
  rl.close();

  console.log(`\n${C.b('All set.')} Start Jarvis with:  ${C.b('npm start')}
Then open ${C.b(`http://127.0.0.1:${cfg.port || DEFAULTS.port}`)} in Chrome or Edge.
First thing to do: open ${C.b(path.join(cfg.vaultPath, 'Memory', 'Profile.md'))} and tell Jarvis about yourself.\n`);
}

function installObsidian(vault) {
  if (!vault) { console.log('Usage: node bin/jarvis.js install-obsidian "/path/to/vault"'); process.exit(1); }
  const dest = path.join(path.resolve(vault), '.obsidian', 'plugins', 'jarvis');
  fs.mkdirSync(dest, { recursive: true });
  for (const f of ['main.js', 'manifest.json', 'styles.css']) fs.copyFileSync(path.join(ROOT, 'obsidian-plugin', f), path.join(dest, f));
  const list = path.join(path.resolve(vault), '.obsidian', 'community-plugins.json');
  let enabled = [];
  try { enabled = JSON.parse(fs.readFileSync(list, 'utf8')); } catch { /* none yet */ }
  if (!enabled.includes('jarvis')) fs.writeFileSync(list, JSON.stringify([...enabled, 'jarvis'], null, 2));
  console.log(C.ok(`Obsidian plugin installed in ${dest}`));
  console.log(C.info('   In Obsidian: open this folder as a vault → Settings → Community plugins → turn off Restricted mode if asked → enable "Jarvis".'));
}

async function doctor() {
  let problems = 0;
  const check = (ok, good, bad) => { console.log(ok ? C.ok(good) : C.bad(bad)); if (!ok) problems++; };
  const cfg = loadConfig();
  console.log(C.b('\nJarvis doctor\n'));
  const major = Number(process.versions.node.split('.')[0]);
  check(major >= 20, `Node.js ${process.versions.node}`, `Node.js ${process.versions.node} is too old. Install version 20 or newer from https://nodejs.org`);
  check(fs.existsSync(path.join(ROOT, 'node_modules', '@anthropic-ai', 'sdk')), 'Dependencies installed', 'Dependencies missing: run  npm install');
  console.log(fs.existsSync(cfg.configFile) ? C.ok(`Config: ${cfg.configFile}`) : C.info('  No jarvis.config.json yet, so defaults are used. Run  npm run setup  to personalise.'));
  console.log(fs.existsSync(cfg.vaultPath) ? C.ok(`Vault: ${cfg.vaultPath}`) : C.info(`  Vault will be created at ${cfg.vaultPath} on first start`));
  const claude = findCommand(cfg.tier3.claudeCommand); const codex = findCommand(cfg.tier3.codexCommand);
  const api = !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
  check(claude || codex || api, `Tier 3 worker: ${[claude && 'Claude Code', codex && 'Codex', api && 'API'].filter(Boolean).join(', ')}`, 'No Tier 3 worker. Install Claude Code: npm install -g @anthropic-ai/claude-code');
  check(claude || api, `Tier 2 quick answers: via ${api ? 'Anthropic API' : 'Claude Code'}`, 'Tier 2 needs Claude Code or an Anthropic API key');
  if (cfg.speech.mode === 'local') {
    for (const [name, url] of [['Whisper', cfg.speech.whisperUrl], ['Kokoro', cfg.speech.kokoroUrl]]) {
      let up = false; try { await fetch(new URL('/', url), { signal: AbortSignal.timeout(1500) }); up = true; } catch { /* down */ }
      check(up, `${name} server reachable`, `${name} server not reachable at ${url} (or switch speech mode to "browser")`);
    }
  } else console.log(C.ok('Speech: browser voice (Chrome or Edge recommended)'));
  let running = false; try { running = (await fetch(`http://127.0.0.1:${cfg.port}/api/status`, { signal: AbortSignal.timeout(1000) })).status < 500; } catch { /* not running */ }
  console.log(running ? C.ok(`Bridge running on port ${cfg.port}`) : C.info(`  Bridge not running (start it with  npm start)`));
  console.log(problems ? `\n${problems} thing${problems > 1 ? 's' : ''} to fix.\n` : `\n${C.b('Everything looks good.')}\n`);
  process.exitCode = problems ? 1 : 0;
}

async function ask(...words) {
  const text = words.join(' ').trim();
  if (!text) { console.log('Usage: node bin/jarvis.js ask "what are my priorities?"'); return; }
  const cfg = loadConfig();
  try {
    const res = await fetch(`http://127.0.0.1:${cfg.port}/api/ask`, { method: 'POST', headers: { 'content-type': 'application/json', ...(cfg.token ? { 'x-jarvis-token': cfg.token } : {}) }, body: JSON.stringify({ text, source: 'api' }) });
    const j = await res.json();
    console.log(`${C.info(`[tier ${j.tier} · ${j.reason} · ${j.ms} ms]`)}\n${j.reply ?? j.error}`);
  } catch { console.log(C.bad('The Bridge is not running. Start it with  npm start')); process.exitCode = 1; }
}
