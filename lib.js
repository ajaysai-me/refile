// Shared helpers. Everything runs locally through chrome.bookmarks.
export const TRASH = 'Refile trash';
const TAG = /(^|\s)#(\p{L}[\p{L}\d_-]*)/gu;
export const tagsOf = t => [...new Set([...t.matchAll(TAG)].map(m => m[2].toLowerCase()))];
export const nameOf = t => t.replace(TAG, '$1').replace(/\s+/g, ' ').trim();
export const cleanTags = s => [...new Set(s.split(/[\s,]+/).map(x => x.replace(/^#+/, '').replace(/[^\p{L}\d_-]/gu, '').replace(/^[^\p{L}]+/u, '').toLowerCase()).filter(Boolean))];
export const makeTitle = (name, tags) => [name.trim(), ...tags.map(t => '#' + t)].filter(Boolean).join(' ');
export function hostOf(url) {
  try { const u = new URL(url); return u.hostname.replace(/^www\./, '') || u.protocol.replace(':', ''); } catch { return ''; }
}
export function urlKey(url) {
  try {
    const u = new URL(url);
    for (const k of [...u.searchParams.keys()]) if (/^(utm_.*|gclid|fbclid|ref)$/i.test(k)) u.searchParams.delete(k);
    const web = /^https?:$/.test(u.protocol);
    return (web ? '' : u.protocol) + u.host.replace(/^www\./, '') + u.pathname.replace(/\/+$/, '') + u.search + u.hash;
  } catch { return url; }
}
export async function load() {
  const roots = (await chrome.bookmarks.getTree())[0].children;
  const items = [], folders = [];
  const walk = (n, path, inTrash, depth) => {
    if (n.url) { items.push({ ...n, folder: path.join(' / '), inTrash, tags: tagsOf(n.title), name: nameOf(n.title) || hostOf(n.url), host: hostOf(n.url) }); return; }
    const isRoot = depth === 0, trash = inTrash || (depth === 1 && n.title === TRASH);
    const p = [...path, n.title];
    const f = { id: n.id, parentId: n.parentId, title: n.title, path: p, label: p.join(' / '), depth, isRoot, syncing: !!n.syncing, inTrash: trash, isTrash: depth === 1 && n.title === TRASH, count: 0 };
    folders.push(f);
    for (const c of n.children || []) { if (c.url) f.count++; walk(c, p, trash, depth + 1); }
  };
  roots.forEach(r => walk(r, [], false, 0));
  // Signed in to Chrome, there are two of each root: synced to your account, and this device only. Prefer the synced one.
  const root = type => roots.find(r => r.folderType === type && r.syncing) || roots.find(r => r.folderType === type);
  const other = root('other') || roots.find(r => r.id === '2') || roots[0];
  const bar = root('bookmarks-bar') || roots.find(r => r.id === '1') || roots[0];
  return { items, folders, otherId: other.id, barId: bar.id };
}
export const findInbox = s => s.folders.find(f => !f.inTrash && !f.isRoot && /^(\d+\s+)?inbox\b/i.test(f.title));
export async function ensureInbox(s) {
  return findInbox(s)?.id || (await chrome.bookmarks.create({ parentId: s.barId, title: 'Inbox' })).id;
}
export async function ensureTrash(s) {
  return s.folders.find(f => f.isTrash)?.id || (await chrome.bookmarks.create({ parentId: s.otherId, title: TRASH })).id;
}
// Suggest a folder by looking at where similar bookmarks already live.
export function suggest(s, item) {
  const inbox = findInbox(s)?.id, score = new Map(), freq = new Map();
  for (const i of s.items) for (const t of i.tags) freq.set(t, (freq.get(t) || 0) + 1);
  const size = new Map();
  for (const i of s.items) {
    if (i.inTrash || i.id === item.id || i.parentId === inbox) continue;
    size.set(i.parentId, (size.get(i.parentId) || 0) + 1);
    let p = i.host && i.host === item.host ? 4 : 0;
    for (const t of item.tags) if (i.tags.includes(t)) p += 3 / Math.sqrt(freq.get(t));
    if (p) score.set(i.parentId, (score.get(i.parentId) || 0) + p);
  }
  let best = null, top = 0;
  for (const [id, v] of score) { const n = v / Math.sqrt(size.get(id)); if (n > top) { top = n; best = id; } }
  const f = s.folders.find(x => x.id === best);
  return f && !f.isRoot && f.id !== item.parentId ? f : null;
}
export function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v);
  }
  e.append(...kids.flat().filter(k => k != null && k !== false));
  return e;
}
export function folderOptions(s, selected, icons = {}) {
  return s.folders.filter(f => !f.inTrash).map(f => el('option', { value: f.id, selected: f.id === selected, title: f.label }, '\u00a0\u00a0\u00a0'.repeat(f.depth) + (icons[f.id] ? icons[f.id] + ' ' : '') + (f.title || 'Untitled')));
}
