// A small Notion API client, plus markdown ⇄ Notion block conversion.
// Works with both API styles:
//   2022-06-28  databases hold rows directly            (default)
//   2025-09-03  databases hold "data sources" that hold rows
// Set notion.apiVersion in jarvis.config.json to choose.

export class NotionClient {
  constructor({ token, version = '2022-06-28', baseUrl = 'https://api.notion.com', fetchImpl = fetch, minGapMs = 340 }) {
    if (!token) throw new Error('Notion token missing');
    this.token = token; this.version = version; this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.fetch = fetchImpl; this.minGapMs = minGapMs; this.last = 0;
    this.dataSources = version >= '2025-09-03';
  }

  // One request at a time, ~3 per second (Notion's limit), with retries on 429 and 5xx.
  async request(method, path, body) {
    for (let attempt = 0; ; attempt++) {
      const wait = this.last + this.minGapMs - Date.now();
      if (wait > 0) await sleep(wait);
      this.last = Date.now();
      const res = await this.fetch(this.baseUrl + path, {
        method,
        headers: { authorization: `Bearer ${this.token}`, 'notion-version': this.version, 'content-type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(30000),
      });
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        await sleep((Number(res.headers.get('retry-after')) || 2 ** attempt) * 1000);
        continue;
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(`Notion ${res.status}: ${json.message || json.code || 'request failed'}`);
        err.status = res.status; err.code = json.code;
        throw err;
      }
      return json;
    }
  }

  getPage(id) { return this.request('GET', `/v1/pages/${id}`); }

  // Returns { id, ds, url }. `ds` is where rows live (the database itself on the older API).
  async createDatabase(parentPageId, title, emoji, properties) {
    const base = { parent: { type: 'page_id', page_id: parentPageId }, title: text(title), icon: { type: 'emoji', emoji } };
    if (this.dataSources) {
      const res = await this.request('POST', '/v1/databases', { ...base, initial_data_source: { properties } });
      return { id: res.id, ds: res.data_sources?.[0]?.id, url: res.url };
    }
    const res = await this.request('POST', '/v1/databases', { ...base, properties });
    return { id: res.id, ds: res.id, url: res.url };
  }

  // All rows matching a query (follows pagination).
  async query(db, { filter, sorts } = {}) {
    const path = this.dataSources ? `/v1/data_sources/${db.ds}/query` : `/v1/databases/${db.id}/query`;
    const rows = []; let cursor;
    do {
      const res = await this.request('POST', path, { filter, sorts, page_size: 100, start_cursor: cursor });
      rows.push(...res.results);
      cursor = res.has_more ? res.next_cursor : undefined;
    } while (cursor);
    return rows;
  }

  async createRow(db, properties, blocks = []) {
    const parent = this.dataSources ? { type: 'data_source_id', data_source_id: db.ds } : { database_id: db.id };
    const page = await this.request('POST', '/v1/pages', { parent, properties, children: blocks.slice(0, 100) });
    if (blocks.length > 100) await this.append(page.id, blocks.slice(100));
    return page;
  }

  async createChildPage(parentPageId, title, emoji, blocks = []) {
    const page = await this.request('POST', '/v1/pages', {
      parent: { page_id: parentPageId }, icon: { type: 'emoji', emoji },
      properties: { title: { title: text(title) } }, children: blocks.slice(0, 100),
    });
    if (blocks.length > 100) await this.append(page.id, blocks.slice(100));
    return page;
  }

  updatePage(id, properties) { return this.request('PATCH', `/v1/pages/${id}`, { properties }); }
  trashPage(id) { return this.request('PATCH', `/v1/pages/${id}`, this.dataSources ? { in_trash: true } : { archived: true }); }

  async append(blockId, blocks) {
    for (let i = 0; i < blocks.length; i += 100) {
      await this.request('PATCH', `/v1/blocks/${blockId}/children`, { children: blocks.slice(i, i + 100) });
    }
  }

  async children(blockId) {
    const out = []; let cursor;
    do {
      const res = await this.request('GET', `/v1/blocks/${blockId}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ''}`);
      out.push(...res.results);
      cursor = res.has_more ? res.next_cursor : undefined;
    } while (cursor);
    return out;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- Property helpers ------------------------------------------------------
export function text(s) {
  const str = String(s ?? '');
  const out = [];
  for (let i = 0; i < str.length || i === 0; i += 2000) out.push({ type: 'text', text: { content: str.slice(i, i + 2000) } });
  return out;
}
export const prop = {
  title: (s) => ({ title: text(String(s).slice(0, 1900)) }),
  rich: (s) => ({ rich_text: text(String(s ?? '').slice(0, 1990)) }),
  check: (b) => ({ checkbox: !!b }),
  num: (n) => ({ number: n == null || Number.isNaN(Number(n)) ? null : Number(n) }),
  date: (iso) => ({ date: iso ? { start: iso } : null }),
  select: (name) => ({ select: name ? { name: String(name).replace(/,/g, ' ').slice(0, 90) } : null }),
  url: (u) => ({ url: u || null }),
};
export function plain(richOrProp) {
  const arr = Array.isArray(richOrProp) ? richOrProp : richOrProp?.title || richOrProp?.rich_text || [];
  return arr.map((t) => t.plain_text ?? t.text?.content ?? '').join('');
}
export function titleOf(page) {
  const p = Object.values(page.properties || {}).find((x) => x.type === 'title' || x.title);
  return plain(p).trim();
}

// Page id from a Notion link or a bare id.
export function pageIdFrom(input) {
  const s = String(input || '').trim();
  const m = s.replace(/-/g, '').match(/([0-9a-f]{32})(?:\?|#|$)/i) || s.replace(/-/g, '').match(/([0-9a-f]{32})/i);
  if (!m) return null;
  const h = m[1].toLowerCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// ---- Markdown → Notion blocks ----------------------------------------------
export function richText(md) {
  const out = [];
  const re = /(\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|(?<![*\w])\*([^*\s][^*]*)\*(?!\*))/g;
  let last = 0; let m;
  const push = (content, annotations = {}, link) => {
    for (let i = 0; i < content.length; i += 2000) {
      out.push({ type: 'text', text: { content: content.slice(i, i + 2000), ...(link ? { link: { url: link } } : {}) }, ...(Object.keys(annotations).length ? { annotations } : {}) });
    }
  };
  while ((m = re.exec(md))) {
    if (m.index > last) push(md.slice(last, m.index));
    if (m[2]) push(m[2], { bold: true });
    else if (m[3]) push(m[3], { code: true });
    else if (m[4]) push(m[4], {}, m[5]);
    else if (m[6]) push(m[6], { italic: true });
    last = m.index + m[0].length;
  }
  if (last < md.length) push(md.slice(last));
  return out.length ? out : [{ type: 'text', text: { content: '' } }];
}

const block = (type, md, extra = {}) => ({ object: 'block', type, [type]: { rich_text: richText(md), ...extra } });

export function mdToBlocks(md) {
  const lines = String(md || '').replace(/^---\n[\s\S]*?\n---\n?/, '').replace(/<!--[\s\S]*?-->/g, '').split('\n');
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^```/.test(l)) {
      const buf = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      blocks.push({ object: 'block', type: 'code', code: { rich_text: text(buf.join('\n')), language: 'plain text' } });
      continue;
    }
    if (!l.trim()) continue;
    let m;
    if ((m = /^(#{1,3})\s+(.*)$/.exec(l))) blocks.push(block(`heading_${m[1].length}`, m[2]));
    else if (/^#{4,6}\s+/.test(l)) blocks.push(block('heading_3', l.replace(/^#+\s+/, '')));
    else if (/^(-{3,}|\*{3,})\s*$/.test(l)) blocks.push({ object: 'block', type: 'divider', divider: {} });
    else if ((m = /^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/.exec(l))) blocks.push(block('to_do', m[2], { checked: m[1] !== ' ' }));
    else if ((m = /^\s*[-*]\s+(.*)$/.exec(l))) blocks.push(block('bulleted_list_item', m[1]));
    else if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(l))) blocks.push(block('numbered_list_item', m[1]));
    else if ((m = /^>\s?(.*)$/.exec(l))) blocks.push(block('quote', m[1]));
    else if (/^\|.*\|\s*$/.test(l)) {
      if (/^\|[\s:|-]+\|\s*$/.test(l)) continue; // table separator row
      blocks.push(block('paragraph', l.replace(/^\||\|\s*$/g, '').split('|').map((c) => c.trim()).join('  ·  ')));
    } else blocks.push(block('paragraph', l));
  }
  return blocks;
}

// ---- Notion blocks → markdown (for pages you edit in Notion, like your Profile) ----
export function blocksToMd(blocks) {
  const rt = (arr = []) => arr.map((t) => {
    let s = t.plain_text ?? t.text?.content ?? '';
    if (!s) return '';
    if (t.annotations?.code) s = `\`${s}\``;
    if (t.annotations?.bold) s = `**${s}**`;
    if (t.annotations?.italic) s = `*${s}*`;
    const href = t.href || t.text?.link?.url;
    return href ? `[${s}](${href})` : s;
  }).join('');
  const out = [];
  let prevList = false;
  for (const b of blocks) {
    const d = b[b.type] || {};
    const list = ['bulleted_list_item', 'numbered_list_item', 'to_do'].includes(b.type);
    if (!list && prevList) out.push('');
    switch (b.type) {
      case 'heading_1': out.push(`# ${rt(d.rich_text)}`, ''); break;
      case 'heading_2': out.push(`## ${rt(d.rich_text)}`, ''); break;
      case 'heading_3': out.push(`### ${rt(d.rich_text)}`, ''); break;
      case 'bulleted_list_item': out.push(`- ${rt(d.rich_text)}`); break;
      case 'numbered_list_item': out.push(`1. ${rt(d.rich_text)}`); break;
      case 'to_do': out.push(`- [${d.checked ? 'x' : ' '}] ${rt(d.rich_text)}`); break;
      case 'quote': case 'callout': out.push(`> ${rt(d.rich_text)}`, ''); break;
      case 'code': out.push('```', rt(d.rich_text), '```', ''); break;
      case 'divider': out.push('---', ''); break;
      case 'paragraph': out.push(rt(d.rich_text), ''); break;
      default: if (d.rich_text) out.push(rt(d.rich_text), '');
    }
    prevList = list;
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
