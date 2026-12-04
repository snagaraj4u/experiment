// Loads Jarvis settings: built-in defaults, then jarvis.config.json, then environment variables.
// Everything here has a sensible default, so Jarvis starts even with no config file at all.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const DEFAULTS = {
  name: 'Jarvis',
  host: '127.0.0.1',            // only this computer can reach the bridge
  port: 7777,
  token: '',                    // optional shared secret; front doors send it as x-jarvis-token
  vaultPath: path.join(ROOT, 'vault'),
  engine: 'claude',             // 'claude' or 'codex' — the Tier 3 worker, switchable any time
  models: {
    router: 'claude-haiku-5-5', // decides the tier when the rules are unsure
    quick: 'claude-haiku-5-5',  // Tier 2: quick answers
    deep: 'claude-opus-5-5',    // Tier 3 fallback when no CLI is installed
  },
  tier3: {
    claudeCommand: 'claude',
    codexCommand: 'codex',
    // Tools the background worker may use without asking. No shell by default.
    allowedTools: ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebSearch', 'WebFetch'],
    maxConcurrent: 2,
    timeoutMinutes: 20,
  },
  speech: {
    // 'browser' uses the browser's built-in voice (free, no setup).
    // 'local' sends audio to Whisper (ears) and Kokoro (voice) servers you run yourself.
    mode: 'browser',
    whisperUrl: 'http://127.0.0.1:8000/v1/audio/transcriptions',
    kokoroUrl: 'http://127.0.0.1:8880/v1/audio/speech',
    kokoroVoice: 'am_michael',
  },
  // Quick answers may search the web for things that change: weather, prices, scores, "latest …".
  quickWeb: true,
  news: {
    // Headlines for "what's in the news?". Add any RSS or Atom feed. If a topic isn't covered, Jarvis searches the web.
    feeds: [
      'https://feeds.bbci.co.uk/news/rss.xml',
      'https://feeds.bbci.co.uk/news/world/rss.xml',
      'https://feeds.bbci.co.uk/news/business/rss.xml',
      'https://feeds.bbci.co.uk/news/science_and_environment/rss.xml',
      'https://hnrss.org/frontpage?count=20',
      'https://techcrunch.com/category/artificial-intelligence/feed/',
      'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml',
      'https://feeds.arstechnica.com/arstechnica/technology-lab',
    ],
  },
  notion: {
    // Your second brain in Notion. Set up with "npm run setup".
    enabled: false,
    parentPage: '',              // link to the Notion page Jarvis builds inside (shared with your integration)
    token: '',                   // better kept in .env as NOTION_TOKEN
    pollSeconds: 15,             // how often Jarvis checks Notion for your edits and Ask Jarvis requests
    apiVersion: '2022-06-28',    // or '2025-09-03' (data sources)
    baseUrl: 'https://api.notion.com',
  },
  schedules: [
    // { "skill": "morning-brief", "at": "07:30", "days": "mon-fri" }
  ],
};

function deepMerge(base, extra) {
  if (!extra || typeof extra !== 'object' || Array.isArray(extra)) return extra ?? base;
  const out = { ...base };
  for (const [k, v] of Object.entries(extra)) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base?.[k] && typeof base[k] === 'object'
      ? deepMerge(base[k], v)
      : v;
  }
  return out;
}

export function loadConfig({ file = process.env.JARVIS_CONFIG || path.join(ROOT, 'jarvis.config.json'), env = process.env } = {}) {
  // Secrets such as ANTHROPIC_API_KEY can live in a .env file next to package.json.
  if (env === process.env && fs.existsSync(path.join(ROOT, '.env'))) {
    try { process.loadEnvFile(path.join(ROOT, '.env')); } catch { /* Node < 20.12: set the variable yourself */ }
  }
  let fromFile = {};
  if (fs.existsSync(file)) {
    try { fromFile = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (e) { throw new Error(`Could not read ${file}: ${e.message}`); }
  }
  const cfg = deepMerge(DEFAULTS, fromFile);
  if (env.JARVIS_PORT) cfg.port = Number(env.JARVIS_PORT);
  if (env.JARVIS_HOST) cfg.host = env.JARVIS_HOST;
  if (env.JARVIS_TOKEN) cfg.token = env.JARVIS_TOKEN;
  if (env.JARVIS_VAULT) cfg.vaultPath = env.JARVIS_VAULT;
  if (env.JARVIS_ENGINE) cfg.engine = env.JARVIS_ENGINE;
  if (env.NOTION_TOKEN && !cfg.notion.token) cfg.notion.token = env.NOTION_TOKEN;
  cfg.vaultPath = path.resolve(ROOT, cfg.vaultPath);
  cfg.configFile = file;
  return cfg;
}

export function saveConfigPatch(cfg, patch) {
  let current = {};
  if (fs.existsSync(cfg.configFile)) current = JSON.parse(fs.readFileSync(cfg.configFile, 'utf8'));
  const next = deepMerge(current, patch);
  fs.writeFileSync(cfg.configFile, JSON.stringify(next, null, 2) + '\n');
  Object.assign(cfg, deepMerge(cfg, patch));
}
