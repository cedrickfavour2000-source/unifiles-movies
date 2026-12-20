// UniFiles Movies: a free, legal film catalogue from the Internet Archive (public-domain and openly licensed films).
// UniFiles provider API v2, modelled on the released official YouTube plugin (video mode, details, quality versions).
// Only Internet Archive items are used. No DRM is touched and nothing restricted is bypassed.

const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const IA = "https://archive.org";
const PAGE = 48;
const ROW = 14;
const isId = id => /^[A-Za-z0-9._-]{1,120}$/.test(id);
// Formats iOS/Android players open directly, best first.
const PLAYABLE = { "h.264": 3, "h.264 IA": 3, "MPEG4": 2, "512Kb MPEG4": 1 };
const FILM_POOL = "(collection:feature_films OR collection:Film_Noir OR collection:SciFi_Horror OR collection:Comedy_Films OR collection:silent_films OR collection:animationandcartoons OR collection:classic_tv OR collection:open-film-trust)";
const CLEAN = 'AND mediatype:movies AND (format:"h.264" OR format:"h.264 IA" OR format:"512Kb MPEG4" OR format:MPEG4) AND NOT title:(sex OR nude OR nudist OR erotic OR madness)';

const ROWS = [
  ["popular", "Popular now", "collection:feature_films"],
  ["noir", "Film noir", "collection:Film_Noir"],
  ["scifi", "Sci-fi & horror classics", "collection:SciFi_Horror"],
  ["comedy", "Comedy", "collection:Comedy_Films"],
  ["western", "Westerns", "collection:feature_films AND subject:western"],
  ["cartoons", "Cartoons & animation", "collection:animationandcartoons"],
  ["tv", "Classic TV", "collection:classic_tv"],
  ["silent", "Silent films", "collection:silent_films"],
  ["open", "Open movies (Blender & more)", "collection:open-film-trust"],
  ["war", "War", "collection:feature_films AND subject:war"],
  ["horror", "Horror", "collection:feature_films AND subject:horror"],
];
const DECADES = [1920, 1930, 1940, 1950, 1960, 1970];
function folderQuery(id) {
  const row = ROWS.find(r => r[0] === id);
  if (row) return row[2];
  const d = /^decade:(\d{4})$/.exec(id);
  if (d && DECADES.includes(Number(d[1]))) return `collection:feature_films AND year:[${d[1]} TO ${Number(d[1]) + 9}]`;
  const s = /^subject:([A-Za-z0-9 '-]{1,40})$/.exec(id);
  if (s) return `${FILM_POOL} AND subject:"${s[1]}"`;
  fail("invalid_path", "Unknown folder");
}
const cleanQuery = q => q.replace(/[^\p{L}\p{N} '-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 100);

function clock(v) {
  if (typeof v !== "string") return null;
  if (/^\d+(?::\d+)+(\.\d+)?$/.test(v)) return Math.round(v.split(":").reduce((t, p) => t * 60 + Number(p), 0) * 1000);
  const m = /(\d+)\s*min/i.exec(v); if (m) return Number(m[1]) * 60000;
  const s = /^(\d+(?:\.\d+)?)$/.exec(v); if (s) return Math.round(Number(s[1]) * 1000);
  return null;
}
const first = v => Array.isArray(v) ? v[0] : v;
const art = id => `${IA}/services/img/${encodeURIComponent(id)}`;
function card(doc, source, series = false) {
  const id = doc?.identifier;
  if (!id || !isId(id)) return null;
  const title = String(first(doc.title) ?? id).trim();
  const year = first(doc.year);
  const sub = [year ? String(year) : null, doc.downloads ? `${Math.round(doc.downloads / 1000)}k views` : null].filter(Boolean).join(" · ");
  // TV items often hold a whole season, so they open as a list of episodes.
  return { id: `ia:${id}`, reference: { sourceInstanceId: source, itemId: `ia:${id}` }, title, kind: series ? "collection" : "video",
    playbackModes: series ? [] : ["video"], subtitle: sub || null, artwork: art(id), durationMs: series ? null : clock(first(doc.runtime)),
    playable: !series, resumePositionMs: 0 };
}
async function search(q, page, rows, sort = "downloads desc") {
  const params = [["q", `${q} ${CLEAN}`], ["fl[]", "identifier"], ["fl[]", "title"], ["fl[]", "year"], ["fl[]", "downloads"], ["fl[]", "runtime"],
    ["sort[]", sort], ["rows", String(rows)], ["page", String(page)], ["output", "json"]];
  const url = `${IA}/advancedsearch.php?${params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&")}`;
  const data = await host.http.json({ url, method: "GET" });
  const docs = data?.response?.docs;
  if (!Array.isArray(docs)) fail("connection_failed", "Internet Archive search failed");
  return { docs, total: Number(data.response.numFound) || 0 };
}
export function parseSearch({ data, sourceInstanceId, parent, page = 1, total = 0 }) {
  const series = parent === "tv";
  const seen = new Set(); const items = [];
  for (const d of data) { const c = card(d, sourceInstanceId, series); if (c && !seen.has(c.id)) { seen.add(c.id); items.push(c); } }
  return { items, sections: [], nextCursor: page * PAGE < total && data.length ? JSON.stringify({ parent, page: page + 1 }) : null };
}
const folder = (source, id, title) => ({ id, reference: { sourceInstanceId: source, itemId: id }, title, kind: "collection",
  playbackModes: [], subtitle: null, artwork: null, durationMs: null, playable: false, resumePositionMs: 0 });

async function home(source) {
  // The Archive throttles bursts, so fetch rows four at a time and retry a failed row once.
  const results = [];
  for (let i = 0; i < ROWS.length; i += 4) {
    results.push(...await Promise.all(ROWS.slice(i, i + 4).map(r => search(r[2], 1, ROW + 8).catch(() => null))));
  }
  for (let i = 0; i < ROWS.length; i++) if (!results[i]) results[i] = await search(ROWS[i][2], 1, ROW + 8).catch(() => null);
  const items = []; const sections = []; const used = new Set();
  results.forEach((res, i) => {
    if (!res) return;
    const row = res.docs.map(d => card(d, source, ROWS[i][0] === "tv")).filter(c => c && !used.has(c.id)).slice(0, ROW);
    row.forEach(c => used.add(c.id));
    const ids = row.map((c, j) => { c.id = `${c.reference.itemId}:${ROWS[i][0]}:${j}`; return c.id; });
    if (row.length) { items.push(...row); sections.push({ title: ROWS[i][1], itemIds: ids }); }
  });
  if (!items.length) fail("connection_failed", "Internet Archive is unreachable");
  const browseAll = [...ROWS.map(r => folder(source, r[0], r[1])), ...DECADES.map(d => folder(source, `decade:${d}`, `${d}s films`))];
  items.push(...browseAll); sections.push({ title: "Browse all", itemIds: browseAll.map(f => f.id) });
  return { items, sections, nextCursor: null };
}

function parseCursor(cursor, parent) {
  if (cursor.length > 4096) fail("invalid_path", "Cursor too large");
  let c; try { c = JSON.parse(cursor); } catch { fail("invalid_path", "Invalid cursor"); }
  if (!c || c.parent !== parent || !Number.isSafeInteger(c.page) || c.page < 1 || c.page > 2000) fail("invalid_path", "Cursor belongs to another folder");
  return c.page;
}

export async function browse({ sourceInstanceId: source, parent = null, query = null, cursor = null }) {
  if (!query?.trim()) query = null;
  if (query !== null) {
    const q = cleanQuery(query); if (!q) return { items: [], sections: [], nextCursor: null };
    const key = `search:${q}`; const page = cursor ? parseCursor(cursor, key) : 1;
    const words = q.split(" ").map(w => w.replace(/'/g, "")).filter(Boolean).join(" AND ");
    const res = await search(`(title:(${words}) OR subject:(${words}) OR creator:(${words})) AND ${FILM_POOL}`, page, PAGE);
    return parseSearch({ data: res.docs, sourceInstanceId: source, parent: key, page, total: res.total });
  }
  if (parent === null) return home(source);
  if (parent.startsWith("ia:")) return episodes(source, parent.slice(3));
  const page = cursor ? parseCursor(cursor, parent) : 1;
  const res = await search(folderQuery(parent), page, PAGE);
  return parseSearch({ data: res.docs, sourceInstanceId: source, parent, page, total: res.total });
}

// ---------- Item files, qualities, subtitles ----------
async function metadata(id) {
  if (!isId(id)) fail("invalid_path", "Archive item ID");
  const data = await host.http.json({ url: `${IA}/metadata/${encodeURIComponent(id)}`, method: "GET" });
  if (!data || data.is_dark || !Array.isArray(data.files)) fail("unsupported", "This film is no longer available");
  return data;
}
const fileUrl = (id, name) => `${IA}/download/${encodeURIComponent(id)}/${name.split("/").map(encodeURIComponent).join("/")}`;
// Group every playable file under the original it was made from, so each group is one film or episode.
export function videoGroups(data) {
  const files = data.files;
  const groups = new Map();
  for (const f of files) {
    const rank = PLAYABLE[f.format];
    if (!rank || typeof f.name !== "string" || !/\.(mp4|m4v|mov)$/i.test(f.name)) continue;
    const key = f.source === "derivative" && typeof f.original === "string" ? f.original : f.name;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ name: f.name, format: f.format, height: Number(f.height) || 0, size: Number(f.size) || 0, rank, length: f.length });
  }
  const out = [];
  for (const [key, list] of groups) {
    list.sort((a, b) => b.height - a.height || b.rank - a.rank || b.size - a.size);
    const base = key.replace(/\.[^.]+$/, "");
    const subs = files.filter(f => typeof f.name === "string" && /\.(srt|vtt)$/i.test(f.name) && (f.name.startsWith(base) || f.name.startsWith(base.replace(/\.[^.]+$/, ""))));
    out.push({ key, versions: list, subs, durationMs: clock(list.find(v => v.length)?.length) });
  }
  const allSubs = files.filter(f => typeof f.name === "string" && /\.(srt|vtt)$/i.test(f.name));
  if (out.length === 1 && !out[0].subs.length) out[0].subs = allSubs; // single film: any subtitle file belongs to it
  return out.sort((a, b) => a.key.localeCompare(b.key, "en", { numeric: true }));
}
function label(v) {
  const q = v.height >= 1000 ? "1080p" : v.height >= 700 ? "720p" : v.height >= 450 ? "480p" : v.height >= 340 ? "360p" : v.height ? `${v.height}p` : "SD";
  const mb = v.size ? ` · ${v.size >= 1e9 ? (v.size / 1e9).toFixed(1) + " GB" : Math.round(v.size / 1e6) + " MB"}` : "";
  return `${q} ${v.format === "512Kb MPEG4" ? "(data saver)" : v.format === "MPEG4" ? "(original)" : ""}`.trim() + mb;
}
function splitItem(itemId) {
  const bar = itemId.indexOf("|");
  return bar < 0 ? { id: itemId, key: null } : { id: itemId.slice(0, bar), key: itemId.slice(bar + 1) };
}
function pick(groups, key) {
  if (!groups.length) fail("unsupported", "No phone-playable video in this item");
  if (key) { const g = groups.find(x => x.key === key); if (!g) fail("invalid_path", "Episode not found"); return g; }
  return groups.reduce((a, b) => ((b.versions[0].size > a.versions[0].size) ? b : a)); // main feature = largest
}
async function episodes(source, raw) {
  const { id } = splitItem(raw);
  const data = await metadata(id);
  const groups = videoGroups(data);
  const title = String(first(data.metadata?.title) ?? id);
  const items = groups.map((g, i) => ({ id: `ia:${id}|${g.key}`, reference: { sourceInstanceId: source, itemId: `ia:${id}|${g.key}` },
    title: groups.length === 1 ? title : g.key.replace(/\.[^.]+$/, "").replace(/[_]+/g, " "), kind: "video", playbackModes: ["video"],
    subtitle: groups.length === 1 ? null : `Part ${i + 1}`, artwork: art(id), durationMs: g.durationMs, playable: true, resumePositionMs: 0 }));
  return { items, sections: [], nextCursor: null };
}

export async function resolve({ itemId, options = {} }) {
  if (options.mode && options.mode !== "video") fail("unsupported", "Movies play as video");
  if (!itemId.startsWith("ia:")) fail("invalid_path", "Unknown item");
  const { id, key } = splitItem(itemId.slice(3));
  const g = pick(videoGroups(await metadata(id)), key);
  let list = g.versions;
  if (options.maxBitrateKbps && !options.mediaIndex) {
    const fit = list.filter(v => v.format === "512Kb MPEG4" || v.height <= 480);
    if (fit.length) list = fit;
  }
  const v = options.mediaIndex ? g.versions[options.mediaIndex - 1] : list[0];
  if (!v) fail("unsupported", "That quality isn't available");
  const subtitles = g.subs.slice(0, 6).map(s => ({ title: /\.asr\./i.test(s.name) ? "English (auto)" : s.name.replace(/\.[^.]+$/, ""),
    language: /\.asr\./i.test(s.name) || /eng|english|\ben\b/i.test(s.name) ? "en" : null, url: fileUrl(id, s.name) }));
  const out = { url: fileUrl(id, v.name), mimeType: "video/mp4", durationMs: g.durationMs, canDownload: true };
  if (subtitles.length) out.subtitles = subtitles;
  return out;
}

export async function details({ itemId }) {
  if (!itemId.startsWith("ia:")) fail("invalid_path", "Unknown item");
  const { id, key } = splitItem(itemId.slice(3));
  const data = await metadata(id);
  const m = data.metadata ?? {};
  const g = pick(videoGroups(data), key);
  const desc = String(first(m.description) ?? "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();
  const facts = [first(m.year) ?? first(m.date)?.slice(0, 4), first(m.creator), [].concat(m.subject ?? []).slice(0, 3).join(", ")].filter(Boolean).join(" · ");
  return { title: String(first(m.title) ?? id), summary: [facts, desc.slice(0, 1500)].filter(Boolean).join("\n\n") || null,
    durationMs: g.durationMs ?? clock(first(m.runtime)), versions: g.versions.map((v, i) => ({ index: i + 1, title: label(v), streams: [] })) };
}

// More like this: films sharing the item's first subject, else the same collection.
export async function related({ sourceInstanceId, itemId, cursor = null }) {
  if (!itemId.startsWith("ia:")) return { items: [], sections: [], nextCursor: null };
  const { id } = splitItem(itemId.slice(3));
  const m = (await metadata(id)).metadata ?? {};
  const subj = [].concat(m.subject ?? []).flatMap(s => String(s).split(/[;,]/)).map(s => s.trim()).find(s => /^[A-Za-z0-9 '-]{3,40}$/.test(s) && !/^(movie|film|feature|full movie)s?$/i.test(s));
  const coll = [].concat(m.collection ?? []).find(c => ["Film_Noir", "SciFi_Horror", "Comedy_Films", "silent_films", "classic_tv", "animationandcartoons"].includes(c)) ?? "feature_films";
  const parent = `related:${id}`; const page = cursor ? parseCursor(cursor, parent) : 1;
  const q = subj ? `${FILM_POOL} AND subject:"${subj}"` : `collection:${coll}`;
  const res = await search(`${q} AND NOT identifier:${id.replace(/[^A-Za-z0-9_-]/g, "?")}`, page, PAGE);
  return parseSearch({ data: res.docs, sourceInstanceId, parent, page, total: res.total });
}
