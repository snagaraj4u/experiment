// THE BRIDGE: one brain for both apps.
// Takes every request from both front doors (the web HUD and the "Ask Jarvis" inbox in Notion),
// streams live events back to every open HUD, keeps Notion in step, and serves the HUD at http://127.0.0.1:7777
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, saveConfigPatch, ROOT } from './config.js';
import { Vault } from './vault.js';
import { LLM } from './llm.js';
import { Brain } from './brain.js';
import { Speech } from './speech.js';
import { NotionSync } from './notion-sync.js';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };
const ALLOWED_ORIGINS = [/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];

export function createBridge({ cfg = loadConfig(), llm, jobs, speech, notionClient } = {}) {
  const vault = new Vault(cfg.vaultPath, { templateDir: path.join(ROOT, 'vault-template') }).ensure();
  llm = llm || new LLM(cfg);
  speech = speech || new Speech(cfg);
  const brain = new Brain({
    cfg, vault, llm, jobs,
    saveEngine: (engine) => { try { saveConfigPatch(cfg, { engine }); } catch { cfg.engine = engine; } },
  });

  // ---- Notion second brain (optional) ----
  if (cfg.notion?.enabled) {
    try { brain.notion = new NotionSync({ cfg, vault, brain, client: notionClient }); }
    catch (e) { brain.notionError = e.message; }
  }

  // ---- Live events (Server-Sent Events) to every open front door ----
  const clients = new Set();
  const broadcast = (ev) => {
    const data = `event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`;
    for (const res of clients) res.write(data);
  };
  brain.on('event', broadcast);
  const keepAlive = setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 25000);
  keepAlive.unref();

  const hudDir = path.join(ROOT, 'hud');

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    const origin = req.headers.origin;

    // Refuse requests that arrive under a foreign host name (protects against DNS rebinding).
    const host = String(req.headers.host || '').replace(/:\d+$/, '');
    if (isLoopback(cfg.host) && !['localhost', '127.0.0.1', '[::1]', '::1'].includes(host)) return send(res, 403, { error: 'Forbidden host' });

    if (origin && ALLOWED_ORIGINS.some((re) => re.test(origin))) {
      res.setHeader('access-control-allow-origin', origin);
      res.setHeader('vary', 'origin');
      res.setHeader('access-control-allow-headers', 'content-type, x-jarvis-token');
      res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
    } else if (origin && url.pathname.startsWith('/api/')) {
      return send(res, 403, { error: 'Origin not allowed' });
    }
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    try {
      if (!url.pathname.startsWith('/api/')) return serveStatic(res, hudDir, url.pathname);

      if (cfg.token && (req.headers['x-jarvis-token'] || url.searchParams.get('token')) !== cfg.token) {
        return send(res, 401, { error: 'Missing or wrong Jarvis token' });
      }

      const route = `${req.method} ${url.pathname}`;
      switch (route) {
        case 'GET /api/status':
          return send(res, 200, { ...brain.status(), speech: await speech.status() });

        case 'POST /api/notion/sync':
          if (!brain.notion) return send(res, 400, { error: 'Notion is not connected. Run "npm run setup".' });
          await brain.notion.enqueue(() => brain.notion.poll());
          return send(res, 200, brain.notion.status());

        case 'GET /api/events': {
          res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
          res.write(`event: hello\ndata: ${JSON.stringify({ type: 'hello', ...brain.status() })}\n\n`);
          clients.add(res);
          req.on('close', () => clients.delete(res));
          return;
        }

        case 'POST /api/ask': {
          const body = await readJson(req);
          if (!body.text?.trim()) return send(res, 400, { error: 'Say something first.' });
          return send(res, 200, await brain.ask({ text: body.text, source: cleanSource(body.source) }));
        }

        case 'GET /api/dashboard':
          return send(res, 200, brain.dashboard());

        case 'GET /api/jobs':
          return send(res, 200, brain.jobs.list());

        case 'POST /api/engine': {
          const { engine } = await readJson(req);
          if (!['claude', 'codex'].includes(engine)) return send(res, 400, { error: 'engine must be claude or codex' });
          brain.saveEngine(engine);
          broadcast({ type: 'changed', what: ['status'] });
          return send(res, 200, brain.status());
        }

        case 'POST /api/tasks': {
          const { text } = await readJson(req);
          if (!text?.trim()) return send(res, 400, { error: 'text required' });
          vault.addTask(text);
          broadcast({ type: 'changed', what: ['tasks'] });
          return send(res, 200, { tasks: vault.tasks() });
        }

        case 'POST /api/tasks/complete': {
          const { text } = await readJson(req);
          const hit = vault.completeTask(String(text || ''));
          broadcast({ type: 'changed', what: ['tasks'] });
          return send(res, hit ? 200 : 404, { done: hit, tasks: vault.tasks() });
        }

        case 'POST /api/skills/run': {
          const { skill, input, source } = await readJson(req);
          if (!vault.skills().some((s) => s.id === skill)) return send(res, 404, { error: `No skill called ${skill}` });
          const job = brain.jobs.start({ text: input || '', skill, source: cleanSource(source) });
          return send(res, 200, job);
        }

        case 'GET /api/vault/file': {
          const p = url.searchParams.get('path') || '';
          if (!p.endsWith('.md')) return send(res, 400, { error: 'Only markdown files' });
          if (!vault.exists(p)) return send(res, 404, { error: 'Not found' });
          return send(res, 200, { path: p, text: vault.read(p) });
        }

        case 'GET /api/vault/search':
          return send(res, 200, vault.search(url.searchParams.get('q') || '', { limit: 12 }));

        case 'POST /api/speech/transcribe': {
          if (speech.mode !== 'local') return send(res, 400, { error: 'Speech mode is "browser"; the browser transcribes.' });
          const audio = await readBody(req, 25 * 1024 * 1024);
          return send(res, 200, { text: await speech.transcribe(audio, req.headers['content-type'] || 'audio/webm') });
        }

        case 'POST /api/speech/speak': {
          if (speech.mode !== 'local') return send(res, 400, { error: 'Speech mode is "browser"; the browser speaks.' });
          const { text } = await readJson(req);
          const mp3 = await speech.speak(String(text || ''));
          res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': mp3.length });
          return res.end(mp3);
        }
      }

      let m;
      if ((m = /^\/api\/jobs\/([\w-]+)$/.exec(url.pathname)) && req.method === 'GET') {
        const j = brain.jobs.get(m[1]);
        if (!j) return send(res, 404, { error: 'No such job' });
        const { _child, _abort, ...rest } = j;
        return send(res, 200, rest);
      }
      if ((m = /^\/api\/jobs\/([\w-]+)\/cancel$/.exec(url.pathname)) && req.method === 'POST') {
        return send(res, brain.jobs.cancel(m[1]) ? 200 : 409, { ok: true });
      }
      return send(res, 404, { error: 'Unknown endpoint' });
    } catch (e) {
      return send(res, e.status || 500, { error: e.message });
    }
  });

  return {
    cfg, vault, brain, server,
    listen: (port = cfg.port, host = cfg.host) => new Promise((resolve) => server.listen(port, host, () => resolve(server.address()))),
    startNotion: () => brain.notion?.start(),
    close: () => new Promise((resolve) => { brain.stop(); brain.notion?.stop(); for (const c of clients) c.end(); clearInterval(keepAlive); server.close(() => resolve()); }),
  };
}

function isLoopback(h) { return ['127.0.0.1', 'localhost', '::1'].includes(h); }
function cleanSource(s) { return ['hud', 'notion', 'voice', 'api', 'schedule', 'phone'].includes(s) ? s : 'api'; }

function send(res, status, body) {
  if (res.headersSent) return;
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('Request too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); }
  catch { throw Object.assign(new Error('Body must be JSON'), { status: 400 }); }
}

function serveStatic(res, dir, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = path.resolve(dir, rel);
  if (!file.startsWith(dir + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res, 404, { error: 'Not found' });
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}

// Started directly: `npm start`
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cfg = loadConfig();
  const bridge = createBridge({ cfg });
  bridge.brain.startScheduler();
  bridge.startNotion()?.then(() => { const n = bridge.brain.notion.status(); console.log(n.ok ? `  ●  Notion second brain connected: ${n.home}` : `  ✘  Notion: ${n.error}`); });
  const addr = await bridge.listen();
  const st = bridge.brain.status();
  const worker = { claude: 'Claude Code', codex: 'Codex', api: `${cfg.models.deep} (API)` }[st.worker] || 'none — run "npm run setup"';
  console.log(`
  ●  ${cfg.name} is online
     HUD        http://${addr.address === '::1' ? 'localhost' : addr.address}:${addr.port}
     Vault      ${st.vault}
     Tier 2     ${st.llm ? `${cfg.models.quick} via ${st.quickVia === 'api' ? 'API' : 'Claude Code'}` : 'off (no Anthropic key or Claude Code yet)'}
     Tier 3     ${worker}   (engine: ${cfg.engine})
     Speech     ${cfg.speech.mode}
     Notion     ${cfg.notion.enabled ? 'connecting…' : 'off (run "npm run setup" to connect your second brain)'}
  Press Ctrl+C to stop.
`);
  const stop = async () => { await bridge.close(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
