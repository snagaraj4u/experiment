// Tier 2: a quick answer from a small, fast model (Claude Haiku 5.5), on any topic, grounded in your vault.
// For questions whose answer changes (weather, prices, scores, "latest …") it searches the web first.
import { fetchNews } from '../news.js';
import { needsFresh } from '../router.js';

export function systemPrompt(cfg, vault, { web = false } = {}) {
  const now = new Date();
  return `You are ${cfg.name}, a friendly, capable personal assistant. The user can ask you about anything: everyday questions, health, money, cooking, travel, learning, work, relationships, tech, science, history, writing, maths, and more.
It is ${now.toLocaleString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })} for the user.
Answers are shown on screen and often read aloud, so:
- Lead with the answer. Match length to the question: one or two sentences for simple facts, up to about 200 words for advice or explanations, unless they ask for more.
- Plain sentences; short bullet lists or numbered steps are fine. No tables, no headings.
- Be specific and practical. When there are options, recommend one and say why.
- Use what you know about the user below when it helps (their location, diet, family, goals). Never invent facts about them.
- For medical, legal or financial questions, give genuinely useful general information, then one short line on when to see a professional. For anything urgent or dangerous, say to contact emergency services first.
- ${web ? 'You can search the web. Do it for anything that changes over time. Name your sources by site name in a few words (e.g. "according to AccuWeather"); no URLs, links or source lists, because the answer is read aloud.' : 'You cannot browse right now. If the answer depends on today\'s data (weather, prices, scores, news), say you can\'t check live and give your best general answer.'}
- If the request really needs deep research, a long document, many steps, or their email/calendar, give a short useful answer and add one line suggesting they say "/deep" followed by the request.

What you know about the user:
${vault.context() || '(nothing saved yet)'}`;
}

export async function handleTier2(r, { cfg, vault, llm, onText, signal }) {
  const isNews = r.intent === 'news' || /\bnews\b|\bheadlines\b/i.test(r.text);
  let web = cfg.quickWeb !== false && (r.fresh || needsFresh(r.text));
  let news = null;
  if (isNews) {
    const topic = r.text.replace(/\b(summari[sz]e|give me|what'?s|the|today'?s|latest|news|headlines|in|on|about|please)\b/gi, ' ').trim();
    news = await fetchNews(cfg.news.feeds, { topic });
    // Feeds unreachable or nothing on this topic: look it up on the web instead.
    web = cfg.quickWeb !== false && !news.items.length;
  }

  if (!llm.available) {
    if (news?.items.length) {
      return { reply: `Latest headlines (set up Claude for a summary):\n${news.items.slice(0, 8).map((i) => `• ${i.title} (${i.source})`).join('\n')}`, data: { news: news.items } };
    }
    const hits = vault.search(r.text, { limit: 3 });
    return {
      reply: `I need Claude Code or an Anthropic API key for quick answers. Run "npm run setup".${hits.length ? `\nMeanwhile, related notes in your vault:\n${hits.map((h) => `• ${h.path}`).join('\n')}` : ''}`,
      ok: false,
    };
  }

  const history = vault.recentConversation(3).flatMap((x) => [
    { role: 'user', content: x.user },
    { role: 'assistant', content: x.reply || '(no reply)' },
  ]);
  let content = r.text;
  if (news?.items.length) {
    content = `${r.text}\n\n<headlines fetched="${new Date().toISOString()}">\n${news.items.map((i, n) => `${n + 1}. ${i.title} — ${i.source}${i.summary ? `: ${i.summary}` : ''} (${i.link})`).join('\n')}\n</headlines>\nGroup the important ones into 3-5 themes, one or two sentences each. Mention the source in brackets.`;
  } else if (news) {
    content = web ? `${r.text}\n\n(Search the web for the latest headlines on this, then group them into 3-5 themes with sources.)`
      : `${r.text}\n\n(The news feeds could not be reached just now. Say so briefly.)`;
  }
  const reply = await llm.quick({ system: systemPrompt(cfg, vault, { web }), messages: [...history, { role: 'user', content }], onText, signal, web });
  return { reply, web, data: news?.items.length ? { news: news.items } : undefined };
}
