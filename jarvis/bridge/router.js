// JEV: sends each request to the right tier.
//   1. Fixed rules first (instant, free, predictable).
//   2. If the rules are unsure and Claude is available, the small model decides.
//   3. Otherwise a sensible default.
// You can always force a tier: start with "/quick" (Tier 2) or "/deep" (Tier 3).

const T1 = [
  ['help', /^(help|\?|what can you do|commands)\b/i],
  ['time', /\bwhat(?:'s| is)? (?:the )?(time|date|day)\b|\bwhat day is it\b/i],
  ['set_priorities', /^(?:set |update |change )?my priorities (?:are|to)[:\s]+(.+)$/i],
  ['priorities', /\b(?:what(?:'s| is| are)|show|list|read|tell me)\b.*\bpriorit(?:y|ies)\b|^priorit(?:y|ies)\??$|\bmy priorities\??$/i],
  ['add_task', /^(?:add|new|create)(?: a)?(?: new)? (?:task|todo|to-do)[:\s]+(.+)$|^(?:todo|task)[:\s]+(.+)$|^remind me to (.+)$/i],
  ['complete_task', /^(?:done|completed?|finished?|tick off|check off|cross off)(?: task)?[:\s]+(.+)$|^mark (.+?) (?:as )?(?:done|complete)$|^i (?:finished|did|completed) (.+)$/i],
  ['tasks', /\b(?:what(?:'s| is| are)|show|list|read)\b.*\b(?:tasks?|to-?dos?|on my plate)\b|^(?:tasks|todos?)\??$/i],
  ['note', /^(?:note|jot(?: down)?|log|remember|capture)(?: that)?[:\s]+(.+)$/i],
  ['today', /\bwhat(?:'s| is) (?:on )?(?:for )?today\b|\bmy day\b|\btoday'?s? (?:note|plan)\b|^today\??$|\bbrief me\b(?! on)/i],
  ['search', /^(?:search|find|look up)(?: (?:my )?(?:notes|vault))?(?: for)?[:\s]+(.+)$|^what did i (?:say|write|note) about (.+)$/i],
  ['jobs', /\b(?:job|jobs|background)\b.*\b(?:status|running|list|show)\b|\bwhat are you working on\b|^jobs\??$/i],
  ['engine', /^(?:switch|change|use)(?: (?:the )?engine)?(?: to)? (claude|codex)\b/i],
  ['skills', /\b(?:list|show|what)\b.*\bskills\b|^skills\??$/i],
  ['last_report', /\b(?:show|open|read|what was)\b.*\b(?:last|latest|recent) report\b/i],
  ['receipts', /\breceipts\b|\bwhat (?:did|have) you (?:do|done) today\b/i],
];

const T3_WORDS = /\b(research|deep dive|investigate|in the background|write (?:me )?(?:a|an|the) (?:report|doc|document|plan|proposal|article|blog|brief|strategy|resume|cv|cover letter)|analy[sz]e|compare\b.+\b(?:and|vs\.?|versus)\b|build (?:me )?(?:a|an)|prepare (?:a|an|my)|create (?:a|an) (?:presentation|deck|spreadsheet|report|plan)|my (?:inbox|email|emails|calendar|drive)|gmail|google (?:calendar|drive)|youtube|send (?:an )?email|schedule (?:a )?meeting|go through|find (?:me )?(?:jobs|roles|candidates))\b/i;
const T2_WORDS = /\b(summari[sz]e|explain|what(?:'s| is| are) (?:a |an |the )?\w+|who (?:is|was)|define|definition|translate|rewrite|rephrase|draft a (?:short|quick)|quick question|news|headlines|tl;?dr|ideas? for|how do i|how to|should i|give me \d+)\b/i;

export function ruleRoute(input, skills = []) {
  let text = String(input || '').trim();
  if (!text) return { tier: 1, intent: 'help', args: [], reason: 'empty request', mode: 'rules', text };

  const force = /^\/(quick|deep|t1|t2|t3)\s+/i.exec(text);
  if (force) {
    text = text.slice(force[0].length).trim();
    const tier = { quick: 2, t2: 2, deep: 3, t3: 3, t1: 1 }[force[1].toLowerCase()];
    if (tier === 3) return { tier, reason: 'you asked for deep work', mode: 'forced', text, skill: matchSkill(text, skills)?.id || null };
    if (tier === 2) return { tier, reason: 'you asked for a quick answer', mode: 'forced', text };
  }

  const runSkill = /^(?:run|start|do)(?: the)? (?:skill )?([\w-]+)(?: skill)?(?:[:\s]+(.*))?$/i.exec(text);
  if (runSkill) {
    const s = skills.find((k) => k.id.toLowerCase() === runSkill[1].toLowerCase() || k.name.toLowerCase() === runSkill[1].toLowerCase());
    if (s) return { tier: s.tier === 2 ? 2 : 3, skill: s.id, reason: `skill: ${s.name}`, mode: 'rules', text: runSkill[2] || text };
  }

  for (const [intent, re] of T1) {
    const m = re.exec(text);
    if (m) return { tier: 1, intent, args: m.slice(1).filter((x) => x !== undefined), reason: `rule: ${intent.replace('_', ' ')}`, mode: 'rules', text };
  }

  const skill = matchSkill(text, skills);
  if (skill) return { tier: skill.tier === 2 ? 2 : 3, skill: skill.id, reason: `skill: ${skill.name}`, mode: 'rules', text };

  if (T3_WORDS.test(text)) return { tier: 3, reason: 'sounds like real work', mode: 'rules', text, skill: null };
  if (/\bnews\b|\bheadlines\b/i.test(text)) return { tier: 2, intent: 'news', reason: 'news roundup', mode: 'rules', text };
  if (T2_WORDS.test(text) && text.split(/\s+/).length <= 40) return { tier: 2, reason: 'quick question', mode: 'rules', text };
  return { tier: null, reason: 'unsure', mode: 'rules', text };
}

export function matchSkill(text, skills) {
  const t = text.toLowerCase();
  return skills.find((s) => s.triggers.some((tr) => tr && t.includes(tr.toLowerCase()))) || null;
}

export async function route(input, { skills = [], llm } = {}) {
  const r = ruleRoute(input, skills);
  if (r.tier) return r;
  if (llm?.available) {
    try {
      const c = await llm.classify(r.text, skills);
      if (c) return { ...r, ...c, mode: 'model', reason: `model: ${c.reason}` };
    } catch { /* fall through to the default */ }
  }
  const long = r.text.split(/\s+/).length > 30;
  return { ...r, tier: long ? 3 : 2, reason: long ? 'long request → real work' : 'default → quick answer', mode: 'default' };
}
