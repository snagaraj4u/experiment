import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Brain, dayMatches, speakable } from '../bridge/brain.js';
import { JobManager, firstParagraph } from '../bridge/tiers/tier3.js';
import { parseFeed } from '../bridge/news.js';
import { tmpVault, testConfig, fakeLLM, fakeSpawn, waitFor } from './helpers.js';

function setup({ llm = fakeLLM(), spawnImpl, cfgExtra } = {}) {
  const vault = tmpVault();
  const cfg = testConfig(vault, cfgExtra);
  const jobs = new JobManager({ cfg, vault, llm, spawnImpl });
  const brain = new Brain({ cfg, vault, llm, jobs });
  const events = [];
  brain.on('event', (e) => events.push(e));
  return { vault, cfg, llm, brain, events, jobs };
}

test('tier 1 answers from the vault with no AI call, and leaves a receipt', async () => {
  const { brain, llm, vault } = setup();
  const r = await brain.ask({ text: 'what are my priorities?', source: 'hud' });
  assert.equal(r.tier, 1);
  assert.match(r.reply, /1\. Land my next QA leadership role/);
  assert.equal(llm.calls.length, 0);
  assert.equal(vault.receipts().length, 1);
  assert.match(vault.read(`Conversations/${vault.receipts()[0] && new Date().toLocaleDateString('sv')}.md`), /what are my priorities/);
});

test('tier 1 changes announce what changed so both front doors refresh', async () => {
  const { brain, events } = setup();
  await brain.ask({ text: 'add task: book flights' });
  assert.ok(events.some((e) => e.type === 'changed' && e.what.includes('tasks')));
});

test('engine switch is a tier 1 command', async () => {
  const { brain, cfg } = setup();
  await brain.ask({ text: 'switch to codex' });
  assert.equal(cfg.engine, 'codex');
});

test('tier 2 streams deltas and grounds the model in the vault', async () => {
  const { brain, events, llm } = setup();
  const r = await brain.ask({ text: 'explain contract testing', source: 'obsidian' });
  assert.equal(r.tier, 2);
  assert.equal(r.reply, 'Hello');
  assert.deepEqual(events.filter((e) => e.type === 'delta').map((e) => e.delta), ['Hel', 'lo']);
  const [, , system] = llm.calls.find((c) => c[0] === 'quick');
  assert.match(system, /<priorities>/);
  assert.ok(events.every((e) => !e.source || e.source === 'obsidian'));
});

test('tier 2 without any model says how to fix it instead of failing', async () => {
  const { brain } = setup({ llm: fakeLLM({ available: false }) });
  const r = await brain.ask({ text: 'explain contract testing' });
  assert.equal(r.ok, false);
  assert.match(r.reply, /npm run setup/);
});

test('model errors become a friendly reply, never a crash', async () => {
  const llm = fakeLLM();
  llm.quick = async () => { throw Object.assign(new Error('rate'), { status: 429 }); };
  const { brain } = setup({ llm });
  const r = await brain.ask({ text: 'explain contract testing' });
  assert.equal(r.ok, false);
  assert.match(r.reply, /rate-limiting/);
});

test('tier 3 via Claude Code: streams the terminal, saves the report, logs the day', async () => {
  const spawnImpl = fakeSpawn([
    { type: 'system', subtype: 'init', session_id: 'abc12345', model: 'claude-opus-5-5' },
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'WebSearch', input: { query: 'qa manager jobs' } }] } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Found 12 roles.' }] } },
    { type: 'result', subtype: 'success', result: '# Jobs\n\nTwelve roles fit you; three stand out.\n\n| a | b |', total_cost_usd: 0.42 },
  ]);
  const { brain, vault, events, jobs } = setup({ spawnImpl, cfgExtra: { tier3: { ...testConfig(tmpVault()).tier3, claudeCommand: process.execPath } } });
  const r = await brain.ask({ text: 'run job-hunt-scan: remote only' });
  assert.equal(r.tier, 3);
  await waitFor(() => jobs.get(r.jobId).status === 'done');
  const job = jobs.get(r.jobId);
  assert.equal(job.worker, 'claude');
  assert.equal(job.costUsd, 0.42);
  assert.equal(job.summary, 'Twelve roles fit you; three stand out.');
  assert.match(vault.read(job.report), /title: "Job hunt scan"/);
  assert.match(vault.read(vault.dailyPath()), /report ready: \[\[Reports\//);
  const { args } = spawnImpl.calls[0];
  assert.equal(args[0], '-p');
  assert.match(args[1], /remote only/, 'skill prompt gets the input');
  assert.ok(args.includes('--allowedTools'));
  assert.ok(!args.join(',').includes('Bash'), 'no shell by default');
  assert.ok(events.some((e) => e.type === 'log' && /⚙ WebSearch qa manager jobs/.test(e.line)));
  assert.ok(events.some((e) => e.type === 'finished' && /report is ready/.test(e.speak)));
});

test('tier 3 falls back to the API worker when no CLI is installed', async () => {
  const { brain, jobs, llm } = setup();
  const r = await brain.ask({ text: '/deep research AI test generation tools' });
  await waitFor(() => jobs.get(r.jobId).status === 'done');
  assert.equal(jobs.get(r.jobId).worker, 'api');
  assert.ok(llm.calls.some((c) => c[0] === 'deep'));
});

test('tier 3 with no worker at all fails clearly', async () => {
  const { brain, jobs } = setup({ llm: fakeLLM({ available: false }) });
  const r = await brain.ask({ text: '/deep research something' });
  assert.equal(r.ok, false);
  await waitFor(() => jobs.get(r.jobId).status === 'failed');
  assert.match(jobs.get(r.jobId).error, /No worker available/);
});

test('a running job can be cancelled', async () => {
  const spawnImpl = fakeSpawn([], { delay: 500 });
  const { jobs } = setup({ spawnImpl, cfgExtra: { tier3: { ...testConfig(tmpVault()).tier3, claudeCommand: process.execPath } } });
  const job = jobs.start({ text: 'long thing' });
  await waitFor(() => job.status === 'running');
  assert.equal(jobs.cancel(job.id), true);
  await waitFor(() => job.status === 'cancelled');
});

test('jobs beyond maxConcurrent wait in the queue', async () => {
  const spawnImpl = fakeSpawn([{ type: 'result', result: 'ok done.' }], { delay: 60 });
  const base = testConfig(tmpVault()).tier3;
  const { jobs } = setup({ spawnImpl, cfgExtra: { tier3: { ...base, claudeCommand: process.execPath, maxConcurrent: 1 } } });
  const a = jobs.start({ text: 'a' }); const b = jobs.start({ text: 'b' });
  await waitFor(() => a.status === 'running');
  assert.equal(b.status, 'queued');
  await waitFor(() => b.status === 'done');
});

test('the scheduler runs a skill once per day at its time', async () => {
  const { brain, jobs, cfg } = setup();
  cfg.schedules = [{ skill: 'morning-brief', at: '00:00', days: 'daily' }];
  brain.startScheduler(60000); brain.startScheduler(60000); // second start the same day must not re-run
  brain.stop();
  assert.equal(jobs.list().filter((j) => j.skill === 'morning-brief').length, 1);
});

test('helpers: dayMatches, speakable, firstParagraph, parseFeed', () => {
  assert.equal(dayMatches('weekdays', 1), true); assert.equal(dayMatches('weekdays', 0), false);
  assert.equal(dayMatches('mon,wed', 3), true); assert.equal(dayMatches('mon,wed', 2), false);
  assert.ok(speakable('word. '.repeat(200)).endsWith('The rest is on screen.'));
  assert.equal(speakable('See https://x.y **bold**'), 'See bold');
  assert.equal(firstParagraph('---\na: 1\n---\n# Title\n\nThe *point* here.\n\nMore'), 'The point here.');
  const rss = '<rss><channel><item><title><![CDATA[AI ships]]></title><link>https://a.b/1</link><pubDate>Thu, 03 Dec 2026 10:00:00 GMT</pubDate><description>&lt;p&gt;Big&lt;/p&gt;</description></item></channel></rss>';
  assert.deepEqual(parseFeed(rss, 'a.b')[0], { title: 'AI ships', link: 'https://a.b/1', date: '2026-12-03T10:00:00.000Z', summary: 'Big', source: 'a.b' });
  const atom = '<feed><entry><title>Hi</title><link href="https://c.d/2"/><updated>2026-12-01T00:00:00Z</updated></entry></feed>';
  assert.equal(parseFeed(atom)[0].link, 'https://c.d/2');
});
