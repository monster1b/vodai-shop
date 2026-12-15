// Vodai Shop backend: a thin, cached proxy to Roblox's public catalog APIs.
// Browsers can't call Roblox APIs directly (no CORS), so the frontend talks to this server.
const express = require('express');
const path = require('path');

const app = express();
app.disable('x-powered-by');
const PORT = process.env.PORT || 8080;

/* ---------- tiny in-memory cache + rate limiter ---------- */
const cache = new Map();
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return hit.val;
  try {
    const val = await fn();
    cache.set(key, { val, exp: Date.now() + ttlMs });
    if (cache.size > 2000) cache.delete(cache.keys().next().value);
    return val;
  } catch (e) {
    if (hit) return hit.val; // Roblox failed: an older answer is better than an error
    throw e;
  }
}

const hits = new Map();
app.use('/api', (req, res, next) => {
  const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.ip;
  const now = Date.now();
  const rec = hits.get(ip) || { n: 0, reset: now + 60000 };
  if (now > rec.reset) { rec.n = 0; rec.reset = now + 60000; }
  rec.n++;
  hits.set(ip, rec);
  if (rec.n > 240) return res.status(429).json({ error: 'Too many requests, slow down a little.' });
  next();
});
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (now > v.reset) hits.delete(k); }, 60000).unref();

/* ---------- helpers ---------- */
// Roblox limits how many requests one internet address can make. Free hosts share addresses,
// so we keep a few calls at a time and quietly retry when Roblox answers 429 (too many requests).
let active = 0;
const waiting = [];
async function takeSlot() {
  if (active < 4) { active++; return; }
  await new Promise((resolve) => waiting.push(resolve));
}
function freeSlot() {
  const next = waiting.shift();
  if (next) next(); else active--;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function rbx(url, opts = {}, retries = 4) {
  await takeSlot();
  try {
    for (let attempt = 0; ; attempt++) {
      const r = await fetch(url, { headers: { Accept: 'application/json' }, ...opts });
      if (r.status === 429 && attempt < retries) {
        // wait longer each time (or as long as Roblox asks, up to 8 seconds), then try again
        const asked = Number(r.headers?.get?.('retry-after')) || 0;
        await sleep(asked ? Math.min(asked, 8) * 1000 : [1500, 3000, 5000, 8000][attempt] || 8000);
        continue;
      }
      if (!r.ok) {
        const err = new Error(`Roblox responded ${r.status}`);
        err.status = r.status;
        throw err;
      }
      return r.json();
    }
  } finally {
    freeSlot();
  }
}

const isId = (s) => /^\d{1,14}$/.test(String(s));

async function thumbsFor(items) {
  const assets = items.filter((i) => i.itemType !== 'Bundle').map((i) => i.id);
  const bundles = items.filter((i) => i.itemType === 'Bundle').map((i) => i.id);
  const map = {};
  const jobs = [];
  if (assets.length) {
    jobs.push(
      cached('ta:' + assets.join(','), 600000, () =>
        rbx(`https://thumbnails.roblox.com/v1/assets?assetIds=${assets.join(',')}&size=250x250&format=Png&isCircular=false`, {}, 1)
      ).then((j) => (j.data || []).forEach((d) => (map['Asset:' + d.targetId] = d.imageUrl)))
        .catch(() => {})
    );
  }
  if (bundles.length) {
    jobs.push(
      cached('tb:' + bundles.join(','), 600000, () =>
        rbx(`https://thumbnails.roblox.com/v1/bundles/thumbnails?bundleIds=${bundles.join(',')}&size=150x150&format=Png&isCircular=false`, {}, 1)
      ).then((j) => (j.data || []).forEach((d) => (map['Bundle:' + d.targetId] = d.imageUrl)))
        .catch(() => {})
    );
  }
  await Promise.all(jobs);
  return map;
}

/* ---------- GET /api/search ---------- */
// q = keyword, creator = creator username, category, sort, cursor, limit
app.get('/api/search', async (req, res) => {
  try {
    const { q = '', creator = '', category = '1', sort = '0', cursor = '', limit = '30' } = req.query;
    if (!String(q).trim() && !String(creator).trim()) {
      return res.status(400).json({ error: 'Type an item name or a creator name.' });
    }
    const p = new URLSearchParams();
    if (String(q).trim()) p.set('Keyword', String(q).trim().slice(0, 120));
    if (String(creator).trim()) p.set('CreatorName', String(creator).trim().slice(0, 50));
    p.set('Category', isId(category) ? category : '1');
    p.set('SortType', isId(sort) ? sort : '0');
    p.set('SortAggregation', '5');
    p.set('Limit', [10, 28, 30].includes(Number(limit)) ? String(limit) : '30');
    p.set('IncludeNotForSale', 'true');
    if (cursor) p.set('Cursor', String(cursor).slice(0, 200));

    const url = 'https://catalog.roblox.com/v1/search/items/details?' + p.toString();
    const json = await cached('s:' + url, 300000, () => rbx(url));
    const data = json.data || [];
    const thumbs = await thumbsFor(data);
    res.json({
      nextCursor: json.nextPageCursor || null,
      items: data.map((i) => ({
        id: i.id,
        type: i.itemType || 'Asset',
        assetType: i.assetType ?? null,
        name: i.name,
        creator: i.creatorName,
        creatorId: i.creatorTargetId,
        price: i.price ?? null,
        priceStatus: i.priceStatus || null,
        favorites: i.favoriteCount ?? null,
        thumb: thumbs[(i.itemType || 'Asset') + ':' + i.id] || null,
      })),
    });
  } catch (e) {
    res.status(e.status === 429 ? 429 : 502).json({
      error: e.status === 429 ? 'Roblox is rate limiting us. Try again in a few seconds.' : 'Could not reach the Roblox catalog right now.',
    });
  }
});

/* ---------- GET /api/resolve?ids=1,2,3 ---------- */
// Look up details for known asset IDs (e.g. numbers found in a screenshot).
app.get('/api/resolve', async (req, res) => {
  try {
    const ids = String(req.query.ids || '').split(',').filter(isId).slice(0, 10);
    if (!ids.length) return res.status(400).json({ error: 'No valid IDs.' });
    const items = await Promise.all(
      ids.map((id) =>
        cached('d:' + id, 600000, () => rbx(`https://economy.roblox.com/v2/assets/${id}/details`)).then(
          (d) => ({
            id: d.AssetId, type: 'Asset', assetType: d.AssetTypeId, name: d.Name,
            creator: d.Creator?.Name, creatorId: d.Creator?.Id,
            price: d.PriceInRobux ?? null, priceStatus: d.IsForSale ? null : 'Off Sale',
          }),
          () => null
        )
      )
    );
    const found = items.filter(Boolean);
    const thumbs = await thumbsFor(found);
    found.forEach((i) => (i.thumb = thumbs['Asset:' + i.id] || null));
    res.json({ items: found });
  } catch (e) {
    res.status(502).json({ error: 'Lookup failed.' });
  }
});

/* ---------- GET /api/img/:id?type=Asset|Bundle ---------- */
// Same-origin thumbnail bytes so the browser can compute visual fingerprints.
app.get('/api/img/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const type = req.query.type === 'Bundle' ? 'Bundle' : 'Asset';
    if (!isId(id)) return res.status(400).end();
    const meta = await cached(`im:${type}:${id}`, 600000, () =>
      type === 'Bundle'
        ? rbx(`https://thumbnails.roblox.com/v1/bundles/thumbnails?bundleIds=${id}&size=150x150&format=Png`)
        : rbx(`https://thumbnails.roblox.com/v1/assets?assetIds=${id}&size=150x150&format=Png`)
    );
    const imageUrl = meta.data?.[0]?.imageUrl;
    if (!imageUrl) return res.status(404).end();
    const host = new URL(imageUrl).hostname;
    if (!host.endsWith('.rbxcdn.com')) return res.status(400).end(); // SSRF guard
    const r = await fetch(imageUrl);
    if (!r.ok) return res.status(502).end();
    res.set('Content-Type', r.headers.get('content-type') || 'image/png');
    res.set('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(await r.arrayBuffer()));
  } catch {
    res.status(502).end();
  }
});


app.get('/healthz', (_req, res) => res.send('ok'));

app.use(express.static(path.join(__dirname, 'public'), {
  etag: true,
  setHeaders(res, filePath) {
    // html/js/css are re-checked on every visit so updates show up right away
    if (/\.(html|js|css)$/.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
    else res.setHeader('Cache-Control', 'public, max-age=86400');
  },
}));

if (require.main === module) {
  app.listen(PORT, () => console.log(`Vodai Shop running on :${PORT}`));
}
module.exports = app;
