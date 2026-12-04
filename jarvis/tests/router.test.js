import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ruleRoute, route } from '../bridge/router.js';
import { fakeLLM } from './helpers.js';

const skills = [
  { id: 'job-hunt-scan', name: 'Job hunt scan', triggers: ['job hunt', 'find me jobs'], tier: 3 },
  { id: 'interview-prep', name: 'Interview prep', triggers: ['prep me for'], tier: 3 },
];

const cases = [
  ['what are my priorities?', 1, 'priorities'],
  ['Priorities?', 1, 'priorities'],
  ['my priorities are: ship v2; hire a lead; rest', 1, 'set_priorities'],
  ['add task: renew passport', 1, 'add_task'],
  ['remind me to call mum', 1, 'add_task'],
  ['done: passport', 1, 'complete_task'],
  ['mark passport as done', 1, 'complete_task'],
  ["what's on my plate", 1, 'tasks'],
  ['note: Acme wants Playwright', 1, 'note'],
  ["what's on today?", 1, 'today'],
  ['search: test strategy', 1, 'search'],
  ['what did I write about flaky tests', 1, 'search'],
  ['what time is it', 1, 'time'],
  ['switch to codex', 1, 'engine'],
  ['list skills', 1, 'skills'],
  ['help', 1, 'help'],
  ['show me the latest report', 1, 'last_report'],
];
for (const [text, tier, intent] of cases) {
  test(`tier ${tier}: "${text}" → ${intent}`, () => {
    const r = ruleRoute(text, skills);
    assert.equal(r.tier, tier);
    assert.equal(r.intent, intent);
  });
}

test('skill triggers route to tier 3 with the skill', () => {
  const r = ruleRoute('prep me for my interview with Stripe on Monday', skills);
  assert.deepEqual([r.tier, r.skill], [3, 'interview-prep']);
});

test('"run <skill>: details" runs the skill with the details as input', () => {
  const r = ruleRoute('run job-hunt-scan: remote only', skills);
  assert.deepEqual([r.tier, r.skill, r.text], [3, 'job-hunt-scan', 'remote only']);
});

test('real-work phrases go to tier 3, quick questions to tier 2, news to tier 2', () => {
  assert.equal(ruleRoute('research the best visual regression tools for 2027').tier, 3);
  assert.equal(ruleRoute('go through my inbox and flag anything urgent').tier, 3);
  assert.equal(ruleRoute('explain mutation testing').tier, 2);
  assert.deepEqual([ruleRoute("summarize today's AI news").tier, ruleRoute("summarize today's AI news").intent], [2, 'news']);
});

test('/quick and /deep force a tier and strip the prefix', () => {
  assert.deepEqual([ruleRoute('/deep what are my priorities').tier, ruleRoute('/deep what are my priorities').text], [3, 'what are my priorities']);
  assert.equal(ruleRoute('/quick research everything').tier, 2);
});

test('unclear requests ask the model, and fall back to a default without it', async () => {
  const llm = fakeLLM({ classify: { tier: 3, reason: 'needs research', skill: null } });
  const r = await route('the Q3 vendor situation', { llm });
  assert.equal(r.tier, 3); assert.equal(r.mode, 'model');
  assert.equal(llm.calls[0][0], 'classify');
  const d = await route('the Q3 vendor situation', { llm: fakeLLM({ available: false }) });
  assert.deepEqual([d.tier, d.mode], [2, 'default']);
});

test('the model is not asked when a rule already decided', async () => {
  const llm = fakeLLM();
  await route('what are my priorities', { llm });
  assert.equal(llm.calls.length, 0);
});
