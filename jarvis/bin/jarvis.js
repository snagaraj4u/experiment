#!/usr/bin/env node
// jarvis setup            guided setup (asks a few questions, writes jarvis.config.json)
// jarvis doctor           checks everything and says what to fix
// jarvis ask "<text>"     talk to a running Bridge from the terminal
// jarvis notion           connect (or reconnect) your Notion second brain
// jarvis packs            list the skill packs you can add
// jarvis add-pack <name>  copy a skill pack into your vault (e.g. student, small-business, qa-leadership)
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { ROOT, loadConfig, DEFAULTS } from '../bridge/config.js';
import { findCommand } from '../bridge/util.js';
import { NotionClient, pageIdFrom } from '../bridge/notion.js';
import { Vault } from '../bridge/vault.js';
import { listPacks, addPack } from '../bridge/packs.js';

const C = { ok: (s) => `\x1b[36m✔\x1b[0m ${s}`, bad: (s) => `\x1b[35m✘\x1b[0m ${s}`, info: (s) => `\x1b[2m${s}\x1b[0m`, b: (s) => `\x1b[1m${s}\x1b[0m` };
const [, , cmd, ...rest] = process.argv;

const commands = { setup, doctor, ask, notion: notionOnly, packs, 'add-pack': addPackCmd };
if (!commands[cmd]) {
  console.log(`Usage:\n  npm run setup        guided setup\n  npm run doctor       check everything\n  npm start            start Jarvis\n  node bin/jarvis.js ask "what are my priorities?"\n  node bin/jarvis.js notion     connect your Notion second brain\n  node bin/jarvis.js packs      list skill packs\n  node bin/jarvis.js add-pack student   add a skill pack to your vault`);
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

  console.log(C.info('\n   Jarvis keeps a working copy of its memory in a local folder of markdown notes (the "vault").\n   Your second brain lives in Notion (next steps); this folder is what the background workers read.'));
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
  console.log(C.info('   "browser" uses your browser\'s built-in voice: nothing to install, works in Chrome and Edge.\n   "local" uses Whisper and Kokoro servers you run yourself (better voice, private).'));
  cfg.speech = { ...(existing.speech || {}), mode: (await q('   Speech mode (browser/local)', existing.speech?.mode || 'browser')).startsWith('l') ? 'local' : 'browser' };

  console.log(`\n6. Routines`);
  const schedules = [];
  if (await yes('   Run your morning brief automatically on weekdays?', true)) {
    schedules.push({ skill: 'morning-brief', at: await q('   At what time? (24h, HH:MM)', '07:30'), days: 'weekdays' });
  }
  if (await yes('   Run a weekly review every Friday afternoon?', false)) schedules.push({ skill: 'weekly-review', at: '17:00', days: 'fri' });
  cfg.schedules = schedules;

  const packList = listPacks();
  if (packList.length) {
    console.log(C.info(`   Extra skill packs: ${packList.map((p) => `${p.name} (${p.skills.join(', ')})`).join('; ')}`));
    const want = (await q('   Add any? Type names separated by commas, or press Enter for none', '')).split(',').map((x) => x.trim()).filter(Boolean);
    if (want.length) {
      const vault = new Vault(path.resolve(ROOT, cfg.vaultPath || DEFAULTS.vaultPath), { templateDir: path.join(ROOT, 'vault-template') }).ensure();
      for (const name of want) {
        const res = addPack(vault, name);
        console.log(res ? C.ok(`Added the ${res.pack} pack${res.added.length ? `: ${res.added.join(', ')}` : ' (already there)'}`) : C.bad(`No pack called "${name}"`));
      }
    }
  }

  fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2) + '\n');
  console.log(C.ok(`\nSaved ${path.relative(process.cwd(), cfgFile) || cfgFile}`));

  if (await yes('\n7. Connect your Notion second brain now?', true)) {
    await connectNotion(q, cfg);
    fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2) + '\n');
  }
  rl.close();

  console.log(`\n${C.b('All set.')} Start Jarvis with:  ${C.b('npm start')}
Then open ${C.b(`http://127.0.0.1:${cfg.port || DEFAULTS.port}`)} in Chrome or Edge.
First thing to do: ${cfg.notion?.enabled ? `open the ${C.b('👤 Profile')} page inside your Jarvis page in Notion` : `open ${C.b(path.join(cfg.vaultPath, 'Memory', 'Profile.md'))}`} and tell Jarvis about yourself.\n`);
}

// Guided Notion connection. Saves the token to .env and the page to the config.
async function connectNotion(q, cfg) {
  console.log(`
   ${C.b('Notion second brain')} — 3 steps in your browser:
   a) Go to https://www.notion.so/profile/integrations (or notion.so/my-integrations) → "New integration" → name it Jarvis →
      choose your workspace → Save. On its page, copy the "Internal Integration Secret".
   b) In Notion, create an empty page called "Jarvis" (anywhere you like).
   c) On that page: ••• (top right) → Connections → search "Jarvis" → Confirm.
   Then copy the page's link (••• → Copy link) for the question below.
`);
  const envFile = path.join(ROOT, '.env');
  const env = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : '';
  const hadToken = /^NOTION_TOKEN=/m.test(env) || !!process.env.NOTION_TOKEN;
  const token = (await q(`   Paste the integration secret${hadToken ? ' (Enter keeps the saved one)' : ''}:`, '')).trim();
  const link = await q('   Paste the link to your Jarvis page:', cfg.notion?.parentPage || '');
  const page = pageIdFrom(link);
  if (!page) { console.log(C.bad('That doesn\'t look like a Notion page link. Run  node bin/jarvis.js notion  to try again.')); return false; }
  const useToken = token || process.env.NOTION_TOKEN || (/^NOTION_TOKEN=(.*)$/m.exec(env)?.[1] ?? '');
  try {
    const client = new NotionClient({ token: useToken, version: cfg.notion?.apiVersion || DEFAULTS.notion.apiVersion });
    const p = await client.getPage(page);
    console.log(C.ok(`Jarvis can see your page: ${p.url || page}`));
  } catch (e) {
    console.log(C.bad(e.status === 401 ? 'Notion rejected that secret. Copy it again from the integration page.'
      : e.status === 404 ? 'Notion says the page isn\'t shared with the integration. Do step (c), then try again.' : `Couldn't reach Notion: ${e.message}`));
    console.log(C.info('   Saved anyway; fix it and run  npm run doctor  to check.'));
  }
  if (token) {
    const rest = env.split('\n').filter((l) => l && !l.startsWith('NOTION_TOKEN=')).join('\n');
    fs.writeFileSync(envFile, `${rest ? `${rest}\n` : ''}NOTION_TOKEN=${token}\n`, { mode: 0o600 });
  }
  cfg.notion = { ...(cfg.notion || {}), enabled: true, parentPage: link };
  console.log(C.ok('Notion connected. On the next  npm start  Jarvis builds your second brain inside that page.'));
  return true;
}

async function notionOnly() {
  const rl = readline.createInterface({ input: stdin, output: stdout });
  const q = async (question, def = '') => (await rl.question(`${question}${def ? C.info(` [${def}]`) : ''} `)).trim() || def;
  const cfgFile = path.join(ROOT, 'jarvis.config.json');
  const cfg = fs.existsSync(cfgFile) ? JSON.parse(fs.readFileSync(cfgFile, 'utf8')) : {};
  if (await connectNotion(q, cfg)) fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2) + '\n');
  rl.close();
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
  if (cfg.notion.enabled) {
    const token = cfg.notion.token || process.env.NOTION_TOKEN;
    let ok = false; let why = 'no NOTION_TOKEN in .env';
    if (token && pageIdFrom(cfg.notion.parentPage)) {
      try { await new NotionClient({ token, version: cfg.notion.apiVersion, baseUrl: cfg.notion.baseUrl }).getPage(pageIdFrom(cfg.notion.parentPage)); ok = true; }
      catch (e) { why = e.status === 404 ? 'the Jarvis page is not shared with your integration (••• → Connections)' : e.status === 401 ? 'the token was rejected' : e.message; }
    } else if (token) why = 'no Jarvis page link set';
    check(ok, 'Notion second brain reachable', `Notion: ${why}. Run  node bin/jarvis.js notion`);
  } else console.log(C.info('  Notion not connected (optional): node bin/jarvis.js notion'));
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

async function packs() {
  const list = listPacks();
  if (!list.length) { console.log('No skill packs found in skill-packs/.'); return; }
  console.log(C.b('Skill packs'));
  for (const p of list) console.log(`  ${C.b(p.name.padEnd(16))} ${p.skills.join(', ')}`);
  console.log(C.info('\nAdd one with: node bin/jarvis.js add-pack <name>   (or say "add the <name> pack" to Jarvis)'));
}

async function addPackCmd() {
  const name = rest.join(' ').trim();
  if (!name) { await packs(); return; }
  const cfg = loadConfig();
  const vault = new Vault(cfg.vaultPath, { templateDir: path.join(ROOT, 'vault-template') }).ensure();
  const res = addPack(vault, name);
  if (!res) { console.log(C.bad(`No pack called "${name}".`)); await packs(); process.exitCode = 1; return; }
  if (res.added.length) console.log(C.ok(`Added the ${res.pack} pack: ${res.added.join(', ')}`));
  if (res.skipped.length) console.log(C.info(`Kept your existing ${res.skipped.join(', ')}`));
  if (!res.added.length && !res.skipped.length) console.log(C.info('Nothing to add.'));
}
