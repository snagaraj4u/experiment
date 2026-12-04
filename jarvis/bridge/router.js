// JEV: sends each request to the right tier.
//   1. Fixed rules first (instant, free, predictable).
//   2. If the rules are unsure and Claude is available, the small model decides.
//   3. Otherwise a sensible default.
// You can always force a tier: start with "/quick" (Tier 2) or "/deep" (Tier 3).
import { parseCalc } from './calc.js';

const T1 = [
  ['help', /^(help|\?|what can you do|commands)\b/i],
  ['time', /\bwhat(?:'s| is)? (?:the )?(time|date|day)\b|\bwhat day is it\b/i],
  ['set_priorities', /^(?:set |update |change )?my priorities (?:are|to)[:\s]+(.+)$/i],
  ['priorities', /\b(?:what(?:'s| is| are)|show|list|read|tell me)\b.*\bpriorit(?:y|ies)\b|^priorit(?:y|ies)\??$|\bmy priorities\??$/i],
  ['add_task', /^(?:add|new|create)(?: a)?(?: new)? (?:task|todo|to-do)[:\s]+(.+)$|^(?:todo|task)[:\s]+(.+)$|^remind me to (.+)$/i],
  ['complete_task', /^(?:done|completed?|finished?|tick off|check off|cross off)(?: task)?[:\s]+(.+)$|^mark (.+?) (?:as )?(?:done|complete)$|^i (?:finished|did|completed) (.+)$/i],
  ['tasks', /\b(?:what(?:'s| is| are)|show|list|read)\b.*\b(?:tasks?|to-?dos?|on my plate)\b|^(?:tasks|todos?)\??$/i],
  ['about_me', /\bwhat (?:do|did) you (?:know|remember) about me\b|\bwhat have you (?:remembered|saved about me)\b|^(?:my facts|memories|show (?:my )?memories)\??$/i],
  ['forget', /^(?:please )?forget(?: that| about| the fact that)?[:\s]+(.+)$/i],
  ['remember', /^(?:please )?(?:remember|keep in mind|save (?:this|the fact))(?: that)?[:\s]+(.+)$/i],
  ['note', /^(?:note|jot(?: down)?|log|capture)(?: that)?[:\s]+(.+)$/i],
  ['today', /\bwhat(?:'s| is) (?:on )?(?:for )?today\b|\bmy day\b|\btoday'?s? (?:note|plan)\b|^today\??$|\bbrief me\b(?! on)/i],
  ['search', /^(?:search|find|look up)(?: in)? (?:my )?(?:notes|vault)(?: for)?[:\s]+(.+)$|^search:\s*(.+)$|^what did i (?:say|write|note) about (.+)$/i],
  ['jobs', /\b(?:job|jobs|background)\b.*\b(?:status|running|list|show)\b|\bwhat are you working on\b|^jobs\??$/i],
  ['engine', /^(?:switch|change|use)(?: (?:the )?engine)?(?: to)? (claude|codex)\b/i],
  ['add_pack', /^(?:add|install|enable|turn on)(?: the)? ([\w -]+?) (?:skills? )?pack$/i],
  ['packs', /\b(?:list|show|what)\b.*\b(?:skill )?packs\b|^(?:skill )?packs\??$/i],
  ['skills', /\b(?:list|show|what)\b.*\bskills\b|^skills\??$/i],
  ['last_report', /\b(?:show|open|read|what was)\b.*\b(?:last|latest|recent) report\b/i],
  ['receipts', /\breceipts\b|\bwhat (?:did|have) you (?:do|done) today\b/i],
];

// Clear signs of real, multi-step work: research, long writing, plans, your accounts.
const T3_WORDS = /\b(research|deep dive|investigate|in the background|write (?:me )?(?:a|an|the|my) (?:report|doc|document|plan|proposal|article|blog(?: post)?|brief|strategy|resume|cv|cover letter|essay|business plan|speech|newsletter)|analy[sz]e|compare\b.+\b(?:and|vs\.?|versus|with)\b|build (?:me )?(?:a|an)|prepare (?:a|an|my)|create (?:a|an) (?:presentation|deck|spreadsheet|report|plan|itinerary|schedule|curriculum)|(?:full|detailed|step[- ]by[- ]step|\d+[- ](?:day|week|month)) (?:plan|itinerary|guide|programme|program)|itinerary|my (?:inbox|email|emails|calendar|drive)|gmail|google (?:calendar|drive)|youtube|send (?:an )?email|schedule (?:a )?meeting|go through|find (?:me )?(?:the best|jobs|roles|candidates|flights|hotels|apartments))\b/i;
// Quick questions: definitions, explanations, advice, small drafts.
const T2_WORDS = /\b(summari[sz]e|explain|what(?:'s| is| are| was| were) (?:a |an |the )?\w+|who (?:is|was|were|are)|where (?:is|are|can)|when (?:is|was|did|does)|why (?:is|are|do|does|did)|how (?:much|many|long|far|old|big|often)|define|definition|meaning of|difference between|translate|convert|rewrite|rephrase|proofread|draft a (?:short|quick)|quick question|news|headlines|tl;?dr|ideas? for|recipe for|how do i|how to|how can i|should i|can you|tell me|recommend|suggest|best way to|is it (?:ok|safe|true|worth)|give me \d+)\b/i;

// Questions whose answer changes day to day: weather, prices, scores, "latest", "open now".
const FRESH = /\b(weather|forecast|temperature (?:in|today|tomorrow)|rain(?:ing)? (?:today|tomorrow)|price of|(?:stock|share) price|stock market|exchange rate|in (?:usd|eur|gbp|inr|dollars|euros|pounds|rupees)\b|bitcoin|crypto|score|who won|who is winning|fixtures?|standings|latest|current(?:ly)?|right now|this (?:week|weekend|month)|tonight|today'?s (?!note|plan|tasks)|open now|near me|nearby|traffic|flight status|release date|election|recent(?:ly)?|just (?:announced|released|happened)|trending|(?:in )?20(?:2[6-9]|3\d)\b)/i;
export function needsFresh(text) { return FRESH.test(String(text || '')); }
const URL_RE = /https?:\/\/[^\s)>\]]+/i;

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
  const calc = parseCalc(text);
  if (calc) return { tier: 1, intent: 'calc', args: [], calc, reason: 'rule: calculator', mode: 'rules', text };

  // A link: read it and summarise (or do what was asked with it).
  if (URL_RE.test(text) && skills.some((s) => s.id === 'summarize-link')) {
    return { tier: 3, skill: 'summarize-link', reason: 'a link to read', mode: 'rules', text };
  }

  const skill = matchSkill(text, skills);
  if (skill) return { tier: skill.tier === 2 ? 2 : 3, skill: skill.id, reason: `skill: ${skill.name}`, mode: 'rules', text };

  const words = text.split(/\s+/).length;
  if (T3_WORDS.test(text)) return { tier: 3, reason: 'sounds like real work', mode: 'rules', text, skill: null };
  if (/\bnews\b|\bheadlines\b/i.test(text)) return { tier: 2, intent: 'news', fresh: true, reason: 'news roundup', mode: 'rules', text };
  if (needsFresh(text) && words <= 40) return { tier: 2, fresh: true, reason: 'needs up-to-date info', mode: 'rules', text };
  if ((T2_WORDS.test(text) || /\?\s*$/.test(text)) && words <= 40) return { tier: 2, reason: 'quick question', mode: 'rules', text };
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
      if (c) return { ...r, ...c, ...(c.tier === 2 && needsFresh(r.text) ? { fresh: true } : {}), mode: 'model', reason: `model: ${c.reason}` };
    } catch { /* fall through to the default */ }
  }
  const long = r.text.split(/\s+/).length > 30;
  return { ...r, tier: long ? 3 : 2, ...(!long && needsFresh(r.text) ? { fresh: true } : {}), reason: long ? 'long request → real work' : 'default → quick answer', mode: 'default' };
}
