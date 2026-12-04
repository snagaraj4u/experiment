import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFrontmatter, localDate } from '../bridge/vault.js';
import { tmpVault } from './helpers.js';

test('first run copies the starter vault (profile, priorities, skills)', () => {
  const v = tmpVault();
  assert.ok(v.exists('Memory/Profile.md'));
  assert.equal(v.priorities().length, 3);
  assert.ok(v.skills().some((s) => s.id === 'job-hunt-scan'));
});

test('ensure() never overwrites the user\'s files', () => {
  const v = tmpVault();
  v.write('Memory/Profile.md', 'mine');
  v.ensure();
  assert.equal(v.read('Memory/Profile.md'), 'mine');
});

test('tasks: add, complete by partial match, and keep the file readable', () => {
  const v = tmpVault();
  v.addTask('Email the recruiter at Acme');
  assert.equal(v.completeTask('recruiter').text, 'Email the recruiter at Acme');
  assert.equal(v.completeTask('recruiter'), null, 'already done');
  assert.match(v.read('Tasks.md'), /- \[x\] Email the recruiter at Acme ✅ \d{4}-\d\d-\d\d/);
});

test('priorities round-trip', () => {
  const v = tmpVault();
  v.setPriorities(['A', 'B']);
  assert.deepEqual(v.priorities(), ['A', 'B']);
});

test('daily note: lines go under the right heading, headings are created when missing', () => {
  const v = tmpVault();
  v.addToDaily('Notes', 'first');
  v.addToDaily('Log', 'did a thing');
  v.addToDaily('Notes', 'second');
  v.addToDaily('Ideas', 'new section');
  const t = v.read(v.dailyPath());
  assert.match(t, /## Notes\n- first\n- second\n/);
  assert.match(t, /## Log\n- did a thing\n/);
  assert.match(t, /## Ideas\n- new section\n/);
});

test('paths outside the vault are refused', () => {
  const v = tmpVault();
  assert.throws(() => v.abs('../../etc/passwd'), /outside the vault/);
  assert.equal(v.read('../../etc/passwd', 'nope'), 'nope');
  assert.equal(v.exists('../secret.md'), false);
});

test('receipts are written as a table and read back', () => {
  const v = tmpVault();
  v.receipt({ source: 'hud', tier: 2, reason: 'quick | question', engine: 'haiku', ms: 1200, ok: true, text: 'explain a|b' });
  const [r] = v.receipts();
  assert.deepEqual([r.tier, r.ms, r.ok, r.text, r.reason], [2, 1200, true, 'explain a|b', 'quick | question']);
});

test('conversation log feeds recent context back', () => {
  const v = tmpVault();
  v.logConversation({ source: 'hud', user: 'hi', reply: 'hello\nthere', tier: 2 });
  assert.deepEqual(v.recentConversation(), [{ user: 'hi', reply: 'hello\nthere' }]);
});

test('reports get frontmatter and unique names', () => {
  const v = tmpVault();
  const a = v.saveReport('Test strategy', 'body');
  const b = v.saveReport('Test strategy', 'body 2');
  assert.notEqual(a, b);
  assert.ok(a.startsWith(`Reports/${localDate()}-test-strategy`));
  assert.match(v.read(a), /^---\ntitle: "Test strategy"/);
});

test('search ranks notes by keyword hits', () => {
  const v = tmpVault();
  v.write('Notes/playwright.md', 'Playwright Playwright Playwright tips');
  assert.equal(v.search('playwright')[0].path, 'Notes/playwright.md');
  assert.deepEqual(v.search('the and'), []);
});

test('frontmatter parser handles inline lists, block lists and booleans', () => {
  const { data, body } = parseFrontmatter('---\nname: X\ntriggers: [a b, "c"]\ntools:\n  - mcp__gmail\n  - Read\nlive: true\n---\nHello');
  assert.deepEqual(data, { name: 'X', triggers: ['a b', 'c'], tools: ['mcp__gmail', 'Read'], live: true });
  assert.equal(body, 'Hello');
});
