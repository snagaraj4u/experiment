// An in-memory imitation of the Notion API, for both the 2022-06-28 and 2025-09-03 styles.
import { randomUUID } from 'node:crypto';

export function fakeNotion({ version = '2022-06-28', token = 'secret_ok', parent = '11111111-2222-3333-4444-555555555555' } = {}) {
  const v2025 = version >= '2025-09-03';
  const pages = new Map([[parent, { id: parent, object: 'page', url: `https://www.notion.so/Jarvis-${parent.replace(/-/g, '')}`, properties: {}, children: [] }]]);
  const dbs = new Map(); // id → { id, title, properties, ds }
  const ds = new Map();  // data source id → db id
  const calls = [];
  let t = 0;
  const json = (status, body) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body });
  const err = (status, code, message) => json(status, { object: 'error', status, code, message });
  const dbOfParent = (p) => (p.database_id ? dbs.get(p.database_id) : p.data_source_id ? dbs.get(ds.get(p.data_source_id)) : null);
  const rowsOf = (db) => [...pages.values()].filter((pg) => pg.dbId === db.id && !pg.trashed);
  const plainOf = (v) => (v?.title || v?.rich_text || []).map((x) => x.text?.content || '').join('');

  function matches(pg, f) {
    if (!f) return true;
    if (f.and) return f.and.every((x) => matches(pg, x));
    if (f.or) return f.or.some((x) => matches(pg, x));
    const v = pg.properties[f.property];
    if (f.checkbox) return !!v?.checkbox === f.checkbox.equals;
    if (f.select?.is_empty) return !v?.select;
    if (f.select?.equals) return v?.select?.name === f.select.equals;
    if (f.date?.equals) return v?.date?.start === f.date.equals;
    throw new Error(`fake notion: unsupported filter ${JSON.stringify(f)}`);
  }

  async function fetchImpl(url, opts = {}) {
    const u = new URL(url); const method = opts.method || 'GET';
    const body = opts.body ? JSON.parse(opts.body) : undefined;
    calls.push({ method, path: u.pathname, body });
    if (opts.headers.authorization !== `Bearer ${token}`) return err(401, 'unauthorized', 'API token is invalid.');
    if (opts.headers['notion-version'] !== version) return err(400, 'validation_error', `fake expects ${version}`);
    const parts = u.pathname.split('/').filter(Boolean).slice(1); // drop v1

    if (method === 'GET' && parts[0] === 'pages') {
      const pg = pages.get(parts[1]);
      return pg ? json(200, pg) : err(404, 'object_not_found', 'Could not find page');
    }
    if (method === 'POST' && parts[0] === 'databases' && parts.length === 1) {
      if (!pages.has(body.parent.page_id)) return err(404, 'object_not_found', 'parent not shared');
      const properties = v2025 ? body.initial_data_source?.properties : body.properties;
      if (!properties) return err(400, 'validation_error', 'properties missing for this version');
      if (v2025 && body.properties) return err(400, 'validation_error', 'use initial_data_source');
      const id = randomUUID(); const dsId = randomUUID();
      dbs.set(id, { id, title: body.title[0].text.content, properties, ds: dsId });
      ds.set(dsId, id);
      return json(200, { object: 'database', id, url: `https://www.notion.so/${id.replace(/-/g, '')}`, ...(v2025 ? { data_sources: [{ id: dsId, name: body.title[0].text.content }] } : {}) });
    }
    if (method === 'POST' && parts[2] === 'query') {
      if ((parts[0] === 'databases') === v2025) return err(400, 'validation_error', 'wrong query endpoint for this version');
      const db = parts[0] === 'databases' ? dbs.get(parts[1]) : dbs.get(ds.get(parts[1]));
      if (!db) return err(404, 'object_not_found', 'no db');
      let rows = rowsOf(db).filter((pg) => matches(pg, body.filter));
      const sort = body.sorts?.[0];
      if (sort?.property) rows.sort((a, b) => (a.properties[sort.property]?.number ?? 0) - (b.properties[sort.property]?.number ?? 0));
      else rows.sort((a, b) => a.created - b.created);
      return json(200, { results: rows.map(withPlain), has_more: false, next_cursor: null });
    }
    if (method === 'POST' && parts[0] === 'pages') {
      const p = body.parent;
      if (p.database_id && v2025) return err(400, 'validation_error', 'use data_source_id parent');
      if (p.data_source_id && !v2025) return err(400, 'validation_error', 'unknown parent type');
      const db = dbOfParent(p);
      if (!db && !pages.has(p.page_id)) return err(404, 'object_not_found', 'parent');
      if (db) for (const k of Object.keys(body.properties)) if (!db.properties[k]) return err(400, 'validation_error', `${k} is not a property that exists`);
      if ((body.children || []).length > 100) return err(400, 'validation_error', 'too many children');
      const id = randomUUID();
      pages.set(id, { id, object: 'page', url: `https://www.notion.so/${id.replace(/-/g, '')}`, dbId: db?.id, parentPage: p.page_id, properties: body.properties, children: body.children || [], created: t++ });
      return json(200, pages.get(id));
    }
    if (method === 'PATCH' && parts[0] === 'pages') {
      const pg = pages.get(parts[1]);
      if (!pg) return err(404, 'object_not_found', 'page');
      Object.assign(pg.properties, body.properties || {});
      if (body.archived || body.in_trash) pg.trashed = true;
      return json(200, pg);
    }
    if (parts[0] === 'blocks' && parts[2] === 'children') {
      const pg = pages.get(parts[1]);
      if (!pg) return err(404, 'object_not_found', 'block');
      if (method === 'PATCH') { if (body.children.length > 100) return err(400, 'validation_error', 'too many'); pg.children.push(...body.children); return json(200, { results: body.children }); }
      return json(200, { results: pg.children.map((b) => ({ ...b, [b.type]: { ...b[b.type], rich_text: (b[b.type].rich_text || []).map((r) => ({ ...r, plain_text: r.text.content })) } })), has_more: false });
    }
    return err(400, 'invalid_request_url', `fake notion: no route for ${method} ${u.pathname}`);
  }

  function withPlain(pg) {
    const properties = Object.fromEntries(Object.entries(pg.properties).map(([k, v]) => [k, v.title ? { type: 'title', title: v.title.map((x) => ({ ...x, plain_text: x.text.content })) } : v]));
    return { ...pg, properties };
  }

  const api = {
    version, token, parent, fetchImpl, calls, pages, dbs,
    db: (title) => [...dbs.values()].find((d) => d.title === title),
    rows: (title) => rowsOf(api.db(title)).sort((a, b) => a.created - b.created),
    titles: (title) => api.rows(title).map((r) => plainOf(Object.values(r.properties).find((x) => x.title))),
    // Simulate the user editing in Notion
    userAddRow(title, properties) { const db = api.db(title); const id = randomUUID(); pages.set(id, { id, url: `https://www.notion.so/${id.replace(/-/g, '')}`, dbId: db.id, properties, children: [], created: t++ }); return id; },
    userEdit(id, properties) { Object.assign(pages.get(id).properties, properties); },
    profilePage: () => [...pages.values()].find((p) => p.parentPage === parent && plainOf(p.properties.title) === 'Profile'),
    plainOf,
  };
  return api;
}
