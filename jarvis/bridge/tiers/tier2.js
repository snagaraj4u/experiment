// Tier 2: a quick answer from a small, fast model (Claude Haiku 5.5), grounded in your vault.
import { fetchNews } from '../news.js';

export function systemPrompt(cfg, vault) {
  return `You are ${cfg.name}, a personal assistant in the user's own "Agentic OS".
Answers are shown on screen and often read aloud, so:
- Lead with the answer. Keep it under 150 words unless asked for more.
- Plain sentences; short bullet lists are fine. No tables, no headings.
- Use what you know about the user below when it helps. Never invent facts about them.
- If the request really needs research, many steps, or their email/calendar, say so in one line and suggest they say "/deep" followed by the request.

What you know about the user:
${vault.context() || '(nothing saved yet)'}`;
}

export async function handleTier2(r, { cfg, vault, llm, onText, signal }) {
  const isNews = r.intent === 'news' || /\bnews\b|\bheadlines\b/i.test(r.text);
  let news = null;
  if (isNews) {
    const topic = r.text.replace(/\b(summari[sz]e|give me|what'?s|the|today'?s|latest|news|headlines|in|on|about|please)\b/gi, ' ').trim();
    news = await fetchNews(cfg.news.feeds, { topic });
  }

  if (!llm.available) {
    if (news?.items.length) {
      return { reply: `Latest headlines (add an Anthropic API key for a summary):\n${news.items.slice(0, 8).map((i) => `• ${i.title} (${i.source})`).join('\n')}`, data: { news: news.items } };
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
  if (news) {
    content = news.items.length
      ? `${r.text}\n\n<headlines fetched="${new Date().toISOString()}">\n${news.items.map((i, n) => `${n + 1}. ${i.title} — ${i.source}${i.summary ? `: ${i.summary}` : ''} (${i.link})`).join('\n')}\n</headlines>\nGroup the important ones into 3-5 themes, one or two sentences each. Mention the source in brackets.`
      : `${r.text}\n\n(The news feeds could not be reached just now. Say so briefly.)`;
  }
  const reply = await llm.quick({ system: systemPrompt(cfg, vault), messages: [...history, { role: 'user', content }], onText, signal });
  return { reply, data: news ? { news: news.items } : undefined };
}
