// Jarvis as a general assistant: calculator, memory of facts, live answers, links, skill packs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseCalc } from '../bridge/calc.js';
import { ruleRoute, needsFresh } from '../bridge/router.js';
import { Brain } from '../bridge/brain.js';
import { JobManager } from '../bridge/tiers/tier3.js';
import { listPacks, findPack, addPack } from '../bridge/packs.js';
import { tmpVault, testConfig, fakeLLM } from './helpers.js';

function setup({ llm = fakeLLM(), cfgExtra } = {}) {
  const vault = tmpVault();
  const cfg = testConfig(vault, cfgExtra);
  const brain = new Brain({ cfg, vault, llm, jobs: new JobManager({ cfg, vault, llm }) });
  const events = [];
  brain.on('event', (e) => events.push(e));
  return { vault, cfg, llm, brain, events };
}

test('calculator: arithmetic, percentages and tips, without eval', () => {
  assert.equal(parseCalc('what is 12*(3+4)?').value, 84);
  assert.equal(parseCalc('2^10').value, 1024);
  assert.equal(parseCalc('100 divided by 8').value, 12.5);
  assert.equal(parseCalc('5 x 3').value, 15);
  assert.equal(parseCalc('what is 1,200 / 3').value, 400);
  assert.equal(parseCalc('15% of 240').value, 36);
  assert.equal(parseCalc('240 minus 20%').value, 192);
  assert.equal(parseCalc('square root of 81').value, 9);
  assert.match(parseCalc('18% tip on 64').text, /11\.52.*75\.52/);
  for (const q of ['what is love', 'what is AI?', '2024', 'process.exit()', '1+', 'constructor', '(1+2']) assert.equal(parseCalc(q), null, q);
});

test('router: memory, sums, packs, links and live questions', () => {
  const skills = [{ id: 'summarize-link', name: 'Summarize link', triggers: [] }, { id: 'trip-planner', name: 'Trip planner', triggers: ['plan a trip'] }];
  const r = (q) => ruleRoute(q, skills);
  assert.equal(r('remember that Priya is allergic to peanuts').intent, 'remember');
  assert.equal(r('remember that Priya is allergic to peanuts').args[0], 'Priya is allergic to peanuts');
  assert.equal(r('what do you know about me?').intent, 'about_me');
  assert.equal(r('forget peanuts').intent, 'forget');
  assert.equal(r('note: the bank called').intent, 'note');
  assert.equal(r('what is 15% of 240').intent, 'calc');
  assert.equal(r('add the student pack').intent, 'add_pack');
  assert.equal(r('add the student pack').args[0], 'student');
  assert.equal(r('list packs').intent, 'packs');
  assert.deepEqual([r('summarize https://example.com/post').tier, r('summarize https://example.com/post').skill], [3, 'summarize-link']);
  assert.equal(r('note: read https://example.com later').intent, 'note', 'a Tier 1 command with a link stays Tier 1');
  const w = r("what's the weather in Chennai tomorrow?");
  assert.deepEqual([w.tier, w.fresh], [2, true]);
  assert.equal(r('who won the match last night').fresh, true);
  assert.equal(r('explain how vaccines work').fresh, undefined);
  assert.equal(r('is it safe to eat raw eggs?').tier, 2);
  assert.equal(r('find me the best laptop under 1000').tier, 3, '"find" no longer means "search my notes"');
  assert.equal(r('search: insurance').intent, 'search');
  assert.equal(r('write me an essay on climate change').tier, 3);
  assert.ok(needsFresh('bitcoin price right now') && !needsFresh('how do I boil an egg'));
});

test('facts: remember, recall, forget, and Tier 2 gets them as context', async () => {
  const { brain, vault, llm, events } = setup();
  let r = await brain.ask({ text: 'remember that I am vegetarian' });
  assert.equal(r.tier, 1);
  assert.match(r.reply, /I'll remember: "I am vegetarian"/);
  assert.ok(events.some((e) => e.type === 'changed' && e.what.includes('facts')));
  await brain.ask({ text: 'remember that Priya is allergic to peanuts.' });
  r = await brain.ask({ text: 'remember that I am vegetarian' });
  assert.match(r.reply, /already know/);
  assert.deepEqual(vault.facts().map((f) => f.text), ['I am vegetarian', 'Priya is allergic to peanuts']);
  assert.match(vault.read('Memory/Facts.md'), /- I am vegetarian _\(\d{4}-\d{2}-\d{2}\)_/);

  r = await brain.ask({ text: 'what do you know about me?' });
  assert.match(r.reply, /Priya is allergic to peanuts/);
  assert.doesNotMatch(r.reply, /e\.g\./, 'template placeholders are left out');

  await brain.ask({ text: 'give me a dinner idea?' });
  const [, , system] = llm.calls.find((c) => c[0] === 'quick');
  assert.match(system, /<things_you_asked_me_to_remember>[\s\S]*I am vegetarian/);
  assert.match(system, /about anything/);

  r = await brain.ask({ text: 'forget peanuts' });
  assert.match(r.reply, /Forgotten:\n• Priya is allergic to peanuts/);
  assert.deepEqual(vault.facts().map((f) => f.text), ['I am vegetarian']);
  r = await brain.ask({ text: 'forget my shoe size' });
  assert.match(r.reply, /don't have anything saved/);
  assert.deepEqual((await brain.dashboard()).facts.map((f) => f.text), ['I am vegetarian']);
});

test('facts: a vault made before Facts.md existed still works', () => {
  const { vault } = setup();
  fs.rmSync(path.join(vault.root, 'Memory/Facts.md'));
  assert.deepEqual(vault.facts(), []);
  vault.addFact('I live in Pune');
  assert.deepEqual(vault.facts().map((f) => f.text), ['I live in Pune']);
});

test('calculator answers in Tier 1 with no AI call', async () => {
  const { brain, llm } = setup();
  const r = await brain.ask({ text: '18% tip on 64' });
  assert.equal(r.tier, 1);
  assert.match(r.reply, /75\.52/);
  assert.equal(llm.calls.length, 0);
});

test('live questions use web search in Tier 2, and the receipt says so', async () => {
  const { brain, llm, vault } = setup();
  const r = await brain.ask({ text: "what's the weather in Lisbon tomorrow?" });
  assert.equal(r.tier, 2);
  assert.match(r.reason, /web search/);
  const call = llm.calls.find((c) => c[0] === 'quick');
  assert.equal(call[3], true, 'web search on');
  assert.match(call[2], /You can search the web/);
  assert.match(vault.receipts().at(-1).engine, /\+ web/);

  await brain.ask({ text: 'explain photosynthesis simply' });
  const plain = llm.calls.filter((c) => c[0] === 'quick').at(-1);
  assert.equal(plain[3], false, 'no web search for timeless questions');
});

test('news falls back to web search when the feeds return nothing', async () => {
  const { brain, llm } = setup(); // test config has no feeds
  const r = await brain.ask({ text: "summarize today's AI news" });
  assert.equal(r.tier, 2);
  const call = llm.calls.find((c) => c[0] === 'quick');
  assert.equal(call[3], true);
  assert.match(call[1], /Search the web for the latest headlines/);
});

test('quickWeb: false turns live lookups off', async () => {
  const { brain, llm } = setup({ cfgExtra: { quickWeb: false } });
  await brain.ask({ text: 'bitcoin price right now?' });
  assert.equal(llm.calls.find((c) => c[0] === 'quick')[3], false);
});

test('skill packs: list, find by short name, add without overwriting', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-packs-'));
  fs.mkdirSync(path.join(dir, 'small-business'));
  fs.writeFileSync(path.join(dir, 'small-business', 'README.md'), '# Small business\nMarketing and customers.\n');
  fs.writeFileSync(path.join(dir, 'small-business', 'marketing-plan.md'), '---\nname: Marketing plan\ntriggers: [marketing plan]\n---\nPlan: {{input}}\n');
  fs.writeFileSync(path.join(dir, 'small-business', 'meeting-prep.md'), '---\nname: Pack meeting prep\n---\nX\n');
  assert.deepEqual(listPacks(dir).map((p) => [p.name, p.about, p.skills]), [['small-business', 'Marketing and customers.', ['Marketing plan', 'Pack meeting prep']]]);
  assert.equal(findPack('small business', dir).name, 'small-business');
  assert.equal(findPack('small', dir).name, 'small-business');
  assert.equal(findPack('nope', dir), null);

  const { brain, vault } = setup({ cfgExtra: { packsDir: dir } });
  const mine = vault.read('Skills/meeting-prep.md');
  let r = await brain.ask({ text: 'add the small business pack' });
  assert.match(r.reply, /Added the small-business pack: marketing-plan/);
  assert.match(r.reply, /Kept your own meeting-prep/);
  assert.equal(vault.read('Skills/meeting-prep.md'), mine);
  assert.ok(vault.skills().some((s) => s.id === 'marketing-plan'));
  r = await brain.ask({ text: 'list packs' });
  assert.match(r.reply, /small-business \(added\)/);
  r = await brain.ask({ text: 'add the cooking pack' });
  assert.match(r.reply, /couldn't find/);
  assert.equal(addPack(vault, 'small-business', dir).added.length, 0);
});

test('the shipped packs and starter skills are well formed', () => {
  const packs = listPacks();
  assert.deepEqual(packs.map((p) => p.name).sort(), ['qa-leadership', 'small-business', 'student']);
  const { vault } = setup();
  const skills = vault.skills();
  assert.ok(skills.length >= 15);
  for (const s of skills) {
    assert.ok(s.name && s.description, `${s.id} has a name and description`);
    assert.ok(s.triggers.length, `${s.id} has triggers`);
    assert.ok(s.prompt.length > 40, `${s.id} has instructions`);
  }
  const triggers = skills.flatMap((s) => s.triggers.map((t) => t.toLowerCase()));
  assert.equal(new Set(triggers).size, triggers.length, 'no trigger phrase is shared by two skills');
});
