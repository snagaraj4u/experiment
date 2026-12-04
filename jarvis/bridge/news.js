// Reads RSS/Atom feeds (no account needed) so Tier 2 can answer "summarize today's AI news".
const entities = (s) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&');
// Feeds often carry HTML inside the text, sometimes entity-encoded: unwrap, decode, strip tags.
const decode = (s) => entities(String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'))
  .replace(/<[^>]+>/g, ' ')
  .replace(/\s+/g, ' ').trim();

const tag = (block, name) => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(block);
  return m ? decode(m[1]) : '';
};

export function parseFeed(xml, source = '') {
  const items = [];
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  for (const b of blocks) {
    const link = tag(b, 'link') || (/<link[^>]*href="([^"]+)"/i.exec(b)?.[1] ?? '');
    const date = tag(b, 'pubDate') || tag(b, 'updated') || tag(b, 'published') || tag(b, 'dc:date');
    items.push({
      title: tag(b, 'title'),
      link,
      date: date ? new Date(date).toISOString() : null,
      summary: (tag(b, 'description') || tag(b, 'summary') || tag(b, 'content')).slice(0, 280),
      source,
    });
  }
  return items.filter((i) => i.title);
}

export async function fetchNews(feeds, { hours = 36, max = 25, fetchImpl = fetch, topic = '' } = {}) {
  const cutoff = Date.now() - hours * 3600e3;
  const results = await Promise.allSettled(feeds.map(async (url) => {
    const res = await fetchImpl(url, { headers: { 'user-agent': 'jarvis-agentic-os/1.0 (+rss reader)' }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    return parseFeed(await res.text(), new URL(url).hostname.replace(/^www\./, ''));
  }));
  let items = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  const fresh = items.filter((i) => !i.date || Date.parse(i.date) >= cutoff);
  if (fresh.length >= 5) items = fresh;
  if (topic) {
    const words = topic.toLowerCase().split(/\W+/).filter((w) => w.length > 1);
    const hit = items.filter((i) => words.some((w) => `${i.title} ${i.summary}`.toLowerCase().includes(w)));
    if (hit.length >= 3) items = hit;
  }
  items.sort((a, b) => (Date.parse(b.date || 0) || 0) - (Date.parse(a.date || 0) || 0));
  return { items: items.slice(0, max), failed: results.filter((r) => r.status === 'rejected').length };
}
