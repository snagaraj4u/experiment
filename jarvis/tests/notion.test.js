import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Brain } from '../bridge/brain.js';
import { JobManager } from '../bridge/tiers/tier3.js';
import { NotionClient, pageIdFrom, mdToBlocks, blocksToMd, richText } from '../bridge/notion.js';
import { NotionSync } from '../bridge/notion-sync.js';
import { fakeNotion } from './fake-notion.js';
import { tmpVault, testConfig, fakeLLM, waitFor } from './helpers.js';

async function setup({ version = '2022-06-28', token, llm = fakeLLM() } = {}) {
  const notion = fakeNotion({ version });
  const vault = tmpVault();
  const cfg = testConfig(vault, { notion: { enabled: true, parentPage: `https://www.notion.so/Jarvis-${notion.parent.replace(/-/g, '')}?pvs=4`, apiVersion: version, pollSeconds: 0 } });
  const brain = new Brain({ cfg, vault, llm, jobs: new JobManager({ cfg, vault, llm }) });
  const client = new NotionClient({ token: token || notion.token, version, fetchImpl: notion.fetchImpl, minGapMs: 0 });
  const sync = new NotionSync({ cfg, vault, brain, client });
  brain.notion = sync;
  await sync.start({ pollSeconds: 0 });
  return { notion, vault, cfg, brain, sync, llm };
}

for (const version of ['2022-06-28', '2025-09-03']) {
  test(`[${version}] first start builds the second brain and copies memory into it`, async () => {
    const { notion, sync } = await setup({ version });
    assert.deepEqual([...notion.dbs.values()].map((d) => d.title).sort(), ['Ask Jarvis', 'Daily Notes', 'Memory', 'Priorities', 'Receipts', 'Reports', 'Tasks']);
    assert.deepEqual(notion.titles('Priorities'), ['Look after my health (sleep, move every day)', 'Make progress on my main goal this month', 'Time with family and friends']);
    assert.equal(notion.titles('Tasks').length, 3);
    assert.ok(notion.profilePage().children.some((b) => b.type === 'heading_2'));
    const st = sync.status();
    assert.equal(st.ok, true);
    assert.match(st.home, /notion\.so\/Jarvis-/);
  });

  test(`[${version}] what you tell Jarvis lands in Notion`, async () => {
    const { notion, brain, sync } = await setup({ version });
    await brain.ask({ text: 'add task: send thank-you note to Acme' });
    await brain.ask({ text: 'done: thank-you note' });
    await brain.ask({ text: 'my priorities are: get the QE lead offer; run the AI test pilot' });
    await brain.ask({ text: 'note: Acme wants k6 experience' });
    await sync.idle();
    const task = notion.rows('Tasks').find((r) => notion.plainOf(r.properties.Task) === 'send thank-you note to Acme');
    assert.equal(task.properties.Done.checkbox, true);
    assert.deepEqual(notion.titles('Priorities'), ['get the QE lead offer', 'run the AI test pilot']);
    const day = notion.rows('Daily Notes')[0];
    assert.ok(day.children.some((b) => JSON.stringify(b).includes('Acme wants k6 experience')));
    assert.ok(notion.rows('Receipts').length >= 4);
    assert.equal(notion.rows('Daily Notes').length, 1, 'one page per day');
  });

  test(`[${version}] facts you ask Jarvis to remember live in the Notion Memory database`, async () => {
    const { notion, vault, sync, brain } = await setup({ version });
    await brain.ask({ text: 'remember that I am vegetarian' });
    await brain.ask({ text: 'remember that my car insurance renews in March' });
    await sync.idle();
    assert.deepEqual(notion.titles('Memory'), ['I am vegetarian', 'my car insurance renews in March']);
    await brain.ask({ text: 'forget car insurance' });
    await sync.idle();
    assert.deepEqual(notion.titles('Memory'), ['I am vegetarian']);
    notion.userAddRow('Memory', { Fact: { title: [{ text: { content: 'Meera starts school in June' } }] } });
    await sync.enqueue(() => sync.poll());
    assert.deepEqual(vault.facts().map((f) => f.text), ['I am vegetarian', 'Meera starts school in June']);
    assert.match((await brain.ask({ text: 'what do you know about me?' })).reply, /Meera starts school/);
  });

  test(`[${version}] what you edit in Notion flows back to Jarvis`, async () => {
    const { notion, vault, sync, brain, llm } = await setup({ version });
    const first = notion.rows('Tasks')[0];
    notion.userEdit(first.id, { Done: { checkbox: true } });
    notion.userAddRow('Tasks', { Task: { title: [{ text: { content: 'Book mock interview' } }] }, Done: { checkbox: false } });
    const pri = notion.rows('Priorities');
    notion.userEdit(pri[2].id, { Rank: { number: 0 } });
    notion.profilePage().children.push({ type: 'paragraph', paragraph: { rich_text: [{ text: { content: 'I lead a team of 9 SDETs.' } }] } });
    await sync.enqueue(() => sync.poll());
    assert.ok(vault.tasks().some((t) => t.text === 'Book mock interview' && !t.done));
    assert.ok(vault.tasks().find((t) => t.text === notion.plainOf(first.properties.Task)).done);
    assert.equal(vault.priorities()[0], 'Time with family and friends');
    assert.match(vault.read('Memory/Profile.md'), /team of 9 SDETs/);
    await brain.ask({ text: 'explain shift-left' });
    assert.match(llm.calls.find((c) => c[0] === 'quick')[2], /team of 9 SDETs/, 'Tier 2 sees the Notion profile');
  });

  test(`[${version}] the Ask Jarvis inbox is a front door`, async () => {
    const { notion, sync } = await setup({ version });
    const ready = notion.userAddRow('Ask Jarvis', { Request: { title: [{ text: { content: 'what are my priorities?' } }] }, Send: { checkbox: true } });
    const draft = notion.userAddRow('Ask Jarvis', { Request: { title: [{ text: { content: 'half-typed reque' } }] }, Send: { checkbox: false } });
    await sync.enqueue(() => sync.poll());
    const row = notion.pages.get(ready).properties;
    assert.equal(row.Status.select.name, 'Done');
    assert.equal(row.Tier.select.name, 'Tier 1');
    assert.match(notion.plainOf(row.Reply), /Look after my health/);
    assert.equal(notion.pages.get(draft).properties.Status, undefined, 'not sent yet, not touched');
    await sync.enqueue(() => sync.poll());
    assert.ok(notion.rows('Receipts').filter((r) => r.properties.From.select.name === 'notion').length === 1, 'answered once');
  });

  test(`[${version}] background work from Notion fills in the report link when done`, async () => {
    const { notion, sync, brain } = await setup({ version });
    const id = notion.userAddRow('Ask Jarvis', { Request: { title: [{ text: { content: '/deep research AI test generation tools' } }] }, Send: { checkbox: true } });
    await sync.enqueue(() => sync.poll());
    assert.equal(notion.pages.get(id).properties.Status.select.name, 'Working');
    await waitFor(() => notion.pages.get(id).properties.Status.select.name === 'Done');
    await sync.idle();
    const row = notion.pages.get(id).properties;
    assert.match(row.Report.url, /^https:\/\/www\.notion\.so\//);
    const report = notion.rows('Reports')[0];
    assert.equal(report.properties.Worker.select.name, 'api');
    assert.ok(report.children.some((b) => b.type === 'heading_1'));
    assert.equal(brain.dashboard().reports[0].notionUrl, row.Report.url);
  });
}

test('a restart reuses the same Notion databases', async () => {
  const { notion, vault, cfg, brain } = await setup();
  const client = new NotionClient({ token: notion.token, version: cfg.notion.apiVersion, fetchImpl: notion.fetchImpl, minGapMs: 0 });
  await new NotionSync({ cfg, vault, brain, client }).start({ pollSeconds: 0 });
  assert.equal(notion.dbs.size, 7);
});

test('a wrong token gives a clear message instead of crashing', async () => {
  const { sync } = await setup({ token: 'secret_wrong' });
  assert.equal(sync.status().ok, false);
  assert.match(sync.status().error, /rejected the token/);
});

test('page links and ids are understood in every common form', () => {
  const id = '0123456789abcdef0123456789abcdef';
  const want = '01234567-89ab-cdef-0123-456789abcdef';
  for (const s of [id, want, `https://www.notion.so/Jarvis-${id}`, `https://www.notion.so/team/Jarvis-${id}?pvs=4`, `https://notion.so/${id}#abc`]) assert.equal(pageIdFrom(s), want, s);
  assert.equal(pageIdFrom('not a link'), null);
});

test('markdown converts to Notion blocks and back', () => {
  const md = '# Title\n\nSome **bold**, *italic*, `code` and [a link](https://x.y).\n\n- one\n- [x] done\n1. first\n\n> quote\n\n```\nnpm start\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |';
  const blocks = mdToBlocks(md);
  assert.deepEqual(blocks.map((b) => b.type), ['heading_1', 'paragraph', 'bulleted_list_item', 'to_do', 'numbered_list_item', 'quote', 'code', 'paragraph', 'paragraph']);
  assert.deepEqual(richText('a **b** c').map((r) => [r.text.content, !!r.annotations?.bold]), [['a ', false], ['b', true], [' c', false]]);
  assert.equal(richText('x'.repeat(4500)).length, 3, 'long text split into 2000-char pieces');
  const back = blocksToMd(blocks.map((b) => ({ ...b, [b.type]: { ...b[b.type], rich_text: b[b.type].rich_text?.map((r) => ({ ...r, plain_text: r.text.content })) } })));
  assert.match(back, /^# Title/);
  assert.match(back, /\*\*bold\*\*/);
  assert.match(back, /\[a link\]\(https:\/\/x\.y\)/);
  assert.match(back, /- \[x\] done/);
});

test('changes made while Notion is unreachable are sent once it is back', async () => {
  const { notion, brain, sync } = await setup();
  const realFetch = sync.client.fetch;
  sync.client.fetch = async () => ({ ok: false, status: 400, headers: new Headers(), json: async () => ({ message: 'offline' }) });
  await brain.ask({ text: 'add task: call the recruiter back' });
  await sync.idle();
  assert.equal(sync.status().ok, false);
  sync.client.fetch = realFetch;
  await sync.enqueue(() => sync.poll());
  assert.ok(notion.titles('Tasks').includes('call the recruiter back'));
  assert.equal(sync.status().ok, true);
});
