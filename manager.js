import { load, ensureTrash, findInbox, cleanTags, makeTitle, urlKey, suggest, el, folderOptions } from './lib.js';
import { coverKeys, coverKey, watchCovers, preview, screenshot, shareImage, dropShareImage, helperMissing } from './preview.js';
import { icon, fillIcons } from './icons.js';
const $ = id => document.getElementById(id);
const stored = (k, ok, d) => { const v = localStorage.getItem(k); return ok.includes(v) ? v : d; };
let s, view = 'all', q = '', active = new Set(), sel = new Set(), limit = 200, undoFn = null, toastT, busy = false, io, covers = new Set(), warned = false;
let layout = stored('refile.layout', ['list', 'grid'], 'grid');
let order = stored('refile.sort', ['recent', 'oldest', 'name', 'site', 'order'], 'recent');
let size = stored('refile.size', ['s', 'm', 'l'], 'm');
let collapsed = new Set(JSON.parse(localStorage.getItem('refile.collapsed') || '[]'));
let folderIcons = {};
const live = () => s.items.filter(i => !i.inTrash);
const VIEWS = {
  all: ['All bookmarks', () => live(), '', 'bookmark'],
  dupes: ['Duplicates', () => dupes().flat(), 'The same page saved more than once, ignoring tracking codes in the link.', 'copy'],
  untagged: ['Without tags', () => live().filter(i => !i.tags.length), 'Select several and add tags from the bar below.', 'tag'],
  trash: ['Trash', () => s.items.filter(i => i.inTrash), 'Bookmarks stay here until you empty the trash.', 'trash']
};
const EMOJI = ['📁', '⭐', '🔖', '📌', '💼', '🏠', '📚', '🎓', '🧠', '💡', '🎨', '✏️', '💻', '🛠️', '🧪', '🚀', '🎵', '🎬', '🎮', '📷', '📰', '🛒', '💰', '✈️', '🍳', '💪', '🌱', '❤️', '🔥', '🗂️'];
function dupes() {
  const m = new Map();
  for (const i of live()) { const k = urlKey(i.url); m.set(k, [...(m.get(k) || []), i]); }
  return [...m.values()].filter(g => g.length > 1);
}
const plural = (n, w = 'bookmark') => `${n} ${w}${n === 1 ? '' : 's'}`;
const favicon = (url, px) => chrome.runtime.getURL(`/_favicon/?size=${px}&pageUrl=${encodeURIComponent(url)}`);
const iconBtn = (name, label, onclick, cls = '') => el('button', { class: 'icon ' + cls, 'aria-label': label, title: label, onclick }, icon(name));
function when(t) {
  if (!t) return '';
  const d = (Date.now() - t) / 1000;
  if (d < 60) return 'just now';
  if (d < 3600) return `${Math.floor(d / 60)} min ago`;
  if (d < 86400) return `${Math.floor(d / 3600)} h ago`;
  if (d < 7 * 86400) { const n = Math.floor(d / 86400); return n === 1 ? 'yesterday' : `${n} days ago`; }
  const a = new Date(t);
  return a.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: a.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}

function toast(text, undo) {
  clearTimeout(toastT); undoFn = undo || null;
  $('toast').firstElementChild.textContent = text; $('toast').lastElementChild.hidden = !undo; $('toast').hidden = false;
  toastT = setTimeout(() => { $('toast').hidden = true; }, 8000);
}
// Runs one change, then redraws once, so bulk edits don't flicker.
async function act(fn) {
  if (busy) return; busy = true;
  try { await fn(); } catch (e) { toast('Chrome couldn’t make that change: ' + e.message); }
  busy = false; await reload();
}
$('toast').lastElementChild.onclick = () => { const f = undoFn; $('toast').hidden = true; if (f) act(f); };
async function reload() {
  s = await load();
  sel = new Set([...sel].filter(id => s.items.some(i => i.id === id)));
  if (!VIEWS[view] && !s.folders.some(f => f.id === view)) view = 'all';
  render();
}
async function moveTo(items, parentId, text) {
  const back = items.map(i => ({ id: i.id, parentId: i.parentId, index: i.index })).sort((a, b) => a.index - b.index);
  for (const i of items) if (i.parentId !== parentId) await chrome.bookmarks.move(i.id, { parentId });
  sel.clear();
  toast(text, async () => { for (const b of back) await chrome.bookmarks.move(b.id, { parentId: b.parentId, index: b.index }); });
}
const trash = items => act(async () => moveTo(items, await ensureTrash(s), `${plural(items.length)} moved to trash`));
const move = (items, id) => act(() => moveTo(items, id, `${plural(items.length)} moved to ${s.folders.find(f => f.id === id).title}`));
function ask(title, body, ok, bad) {
  return new Promise(res => {
    const d = $('dlg'); d.querySelector('h2').textContent = title; $('dlgBody').replaceChildren(...body); $('dlgOk').textContent = ok;
    $('dlgOk').style.background = bad ? 'var(--bad)' : ''; d.returnValue = ''; $('dlgCancel').onclick = () => d.close('');
    d.onclose = () => res(d.returnValue === 'ok'); d.showModal();
  });
}
const field = (label, input) => el('label', {}, label, input);

// Folder icons. Chrome bookmarks can't hold one, so Refile keeps them itself.
const folderIcon = f => folderIcons[f.id] ? el('span', { class: 'emo' }, folderIcons[f.id]) : icon(f.id === findInbox(s)?.id ? 'inbox' : 'folder');
async function setFolderIcon(id, v) {
  if (v) folderIcons[id] = v; else delete folderIcons[id];
  if (chrome.storage?.local) await chrome.storage.local.set({ 'refile.folderIcons': folderIcons });
}
function iconPicker(current) {
  let value = current || '';
  const pick = v => { value = v; for (const b of box.children) b.setAttribute('aria-pressed', String(b.dataset.v === value)); };
  const box = el('div', { class: 'picker', role: 'group', 'aria-label': 'Folder icon' },
    el('button', { type: 'button', 'data-v': '', title: 'No icon', 'aria-label': 'No icon', onclick: () => pick('') }, icon('folder')),
    EMOJI.map(e => el('button', { type: 'button', 'data-v': e, 'aria-label': e, onclick: () => pick(e) }, e)));
  pick(value);
  return { el: el('div', { class: 'pickfield' }, el('span', { class: 'flabel' }, 'Icon'), box), value: () => value };
}

async function edit(i) {
  const n = el('input', { type: 'text', value: i.name, required: true }), t = el('input', { type: 'text', value: i.tags.join(' '), placeholder: 'design inspiration' }), u = el('input', { type: 'text', value: i.url, required: true });
  const f = el('select', {}, folderOptions(s, i.parentId, folderIcons));
  if (!await ask('Edit bookmark', [field('Name', n), field('Tags', t), field('Link', u), field('Folder', f)], 'Save')) return;
  act(async () => {
    await chrome.bookmarks.update(i.id, { title: makeTitle(n.value, cleanTags(t.value)), url: u.value.trim() });
    if (f.value && f.value !== i.parentId) await chrome.bookmarks.move(i.id, { parentId: f.value });
    toast('Saved', async () => { await chrome.bookmarks.update(i.id, { title: i.title, url: i.url }); await chrome.bookmarks.move(i.id, { parentId: i.parentId, index: i.index }); });
  });
}

// One bookmark: a card with its cover in grid view, or a row in list view.
// The whole card or row opens the page; buttons on it sit above that link.
function row(i) {
  const grid = layout === 'grid', opens = /^(https?|file):/.test(i.url);
  const toggle = e => { e.target.checked ? sel.add(i.id) : sel.delete(i.id); r.classList.toggle('on', e.target.checked); bulk(); };
  const to = view === findInbox(s)?.id ? suggest(s, i) : null;
  const check = el('input', { type: 'checkbox', checked: sel.has(i.id), 'aria-label': 'Select ' + i.name, onchange: toggle });
  const link = opens ? el('a', { href: i.url, target: '_blank', rel: 'noopener', title: i.url }, i.name) : el('strong', {}, i.name);
  link.setAttribute('draggable', 'false');
  const name = el('div', { class: 'name' }, grid ? el('img', { alt: '', loading: 'lazy', src: favicon(i.url, 32) }) : null, link);
  const meta = el('div', { class: 'meta' }, el('span', {}, i.host), VIEWS[view] ? el('span', {}, i.folder.split(' / ').slice(-1)[0]) : null, grid ? el('span', {}, when(i.dateAdded)) : null);
  const chips = el('div', { class: 'chips' }, i.tags.map(t => tagBtn(t)));
  const sugg = to ? el('button', { class: 'sugg', onclick: () => move([i], to.id) }, icon('sparkles'), 'Move to ' + to.title) : null;
  const editBtn = iconBtn('pencil', 'Edit ' + i.name, () => edit(i)), trashBtn = i.inTrash ? null : iconBtn('trash', 'Move ' + i.name + ' to trash', () => trash([i]), 'bad');
  const base = { class: (grid ? 'card' : 'row') + (sel.has(i.id) ? ' on' : ''), draggable: true, ondragstart: e => { e.dataTransfer.setData('text/refile', JSON.stringify(sel.has(i.id) ? [...sel] : [i.id])); } };
  let r;
  if (grid) {
    const shot = el('div', { class: 'shot' + (covers && /^https?:/.test(i.url) ? ' loading' : '') }, el('div', { class: 'ph' }, el('img', { alt: '', loading: 'lazy', src: favicon(i.url, 64) }), i.host));
    shot.dataset.url = i.url; io.observe(shot);
    r = el('article', base, shot, el('label', { class: 'pick' }, check), el('div', { class: 'float' }, editBtn, trashBtn), el('div', { class: 'body' }, name, meta, chips, sugg));
  } else {
    r = el('div', base, check, el('img', { alt: '', loading: 'lazy', src: favicon(i.url, 32) }), el('div', {}, name, el('div', { class: 'meta' }, ...meta.childNodes, ...(i.tags.length ? [el('span', { class: 'chips' }, i.tags.map(t => tagBtn(t)))] : []))),
      el('span', { class: 'when' }, when(i.dateAdded)), el('div', { class: 'acts' }, sugg, editBtn, trashBtn));
  }
  return r;
}
// Shows a card's cover: the kept screenshot if there is one; otherwise the page's
// share image straight away, swapped for the real screenshot once shot-scraper has it.
// If the screenshot can't be taken, the share image stays.
function show(box, src, real) {
  if (!src || !box.isConnected || (!real && box.dataset.real)) return;
  if (real) box.dataset.real = '1';
  box.classList.remove('loading');
  box.querySelector(':scope>img')?.remove();
  const img = el('img', { alt: '', class: real ? '' : 'og', referrerPolicy: 'no-referrer', decoding: 'async', src, onload: () => img.classList.add('ready', ...(!real && img.naturalWidth < 480 ? ['small'] : [])),
    onerror: () => { img.remove(); if (!real) dropShareImage(box.dataset.url); } });
  box.append(img);
}
async function fill(box) {
  const url = box.dataset.url, kept = await preview(url);
  if (kept) return show(box, kept, true);
  shareImage(url).then(src => show(box, src, false));
  const shot = await screenshot(url);
  box.classList.remove('loading');
  if (shot) show(box, shot, true);
  else if (helperMissing() && !warned) { warned = true; toast('Screenshots need the shot-scraper helper. In Terminal, run native/install.sh from the Refile folder, then reload Refile.'); }
}

const tagBtn = (t, n) => el('button', { class: 'tag', 'aria-pressed': String(active.has(t)), onclick: () => { active.has(t) ? active.delete(t) : active.add(t); limit = 200; render(); } }, '#' + t, n ? el('span', { class: 'c' }, ' ' + n) : null);
const SORTS = {
  recent: (a, b) => (b.dateAdded || 0) - (a.dateAdded || 0),
  oldest: (a, b) => (a.dateAdded || 0) - (b.dateAdded || 0),
  name: (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
  site: (a, b) => a.host.localeCompare(b.host) || a.name.localeCompare(b.name)
};
function results() {
  const ids = VIEWS[view] ? null : new Set([view]);
  if (ids) for (const f of s.folders) if (ids.has(f.parentId)) ids.add(f.id);
  let r = ids ? s.items.filter(i => ids.has(i.parentId)) : VIEWS[view][1]();
  for (const w of q.toLowerCase().split(/\s+/).filter(Boolean)) r = r.filter(i => w.startsWith('#') ? i.tags.some(t => t.startsWith(w.slice(1))) : (i.title + ' ' + i.url + ' ' + i.folder).toLowerCase().includes(w));
  r = r.filter(i => [...active].every(t => i.tags.includes(t)));
  return SORTS[order] ? [...r].sort(SORTS[order]) : r;
}
function go(v) { view = v; active.clear(); sel.clear(); q = ''; $('q').value = ''; limit = 200; render(); scrollTo(0, 0); }

function rail() {
  const nav = (id, label, n, ico, { depth = 0, drop = false, caret = null } = {}) => {
    const b = el('button', { class: 'nav', 'aria-current': String(view === id), title: label, style: `padding-left:${10 + depth * 16}px`, onclick: () => go(id),
      ondragover: drop && (e => { e.preventDefault(); e.currentTarget.classList.add('drop'); }), ondragleave: drop && (e => e.currentTarget.classList.remove('drop')),
      ondrop: drop && (e => { e.preventDefault(); e.currentTarget.classList.remove('drop'); let a; try { a = JSON.parse(e.dataTransfer.getData('text/refile')); } catch { return; } move(s.items.filter(i => a.includes(i.id)), id); }) },
      caret, ico, el('span', { class: 'lbl' }, label), el('span', { class: 'n' }, n ? String(n) : ''));
    return b;
  };
  $('views').replaceChildren(...Object.entries(VIEWS).map(([k, v]) => nav(k, v[0], k === 'dupes' ? dupes().length : v[1]().length, icon(v[3]))));
  const folders = s.folders.filter(f => !f.inTrash), hasKids = new Set(folders.map(f => f.parentId)), byId = new Map(folders.map(f => [f.id, f]));
  const hidden = f => { for (let p = byId.get(f.parentId); p; p = byId.get(p.parentId)) if (collapsed.has(p.id)) return true; return false; };
  $('tree').replaceChildren(...folders.filter(f => !hidden(f)).map(f => {
    const open = !collapsed.has(f.id), kids = hasKids.has(f.id);
    const caret = el('span', { class: 'caret' + (kids ? (open ? ' open' : '') : ' none'), onclick: kids && (e => { e.stopPropagation(); toggleFolder(f.id); }) }, icon('chevron'));
    const b = nav(f.id, f.title || 'Untitled', f.count, folderIcon(f), { depth: f.depth, drop: true, caret });
    if (kids) { b.setAttribute('aria-expanded', String(open)); b.onkeydown = e => { if ((e.key === 'ArrowRight' && !open) || (e.key === 'ArrowLeft' && open)) { e.preventDefault(); toggleFolder(f.id); } }; }
    return b;
  }));
}
function toggleFolder(id) {
  collapsed.has(id) ? collapsed.delete(id) : collapsed.add(id);
  localStorage.setItem('refile.collapsed', JSON.stringify([...collapsed]));
  rail();
  document.querySelector(`#tree .nav[aria-current=true]`)?.blur();
}
function bulk() {
  $('bulk').hidden = !sel.size; $('list').classList.toggle('selecting', sel.size > 0); $('bulkCount').textContent = `${sel.size} selected`;
  $('bulkTrash').hidden = view === 'trash';
  $('bulkMove').replaceChildren(el('option', { value: '' }, 'Move to…'), ...folderOptions(s, null, folderIcons));
}
function actions(r) {
  const f = s.folders.find(x => x.id === view), a = [];
  if (r.length && view !== 'dupes') a.push(el('button', { class: 'line', title: 'Select all (⌘A)', onclick: selectAll }, icon('check'), 'Select all'));
  if (view === 'trash' && r.length) a.push(el('button', { class: 'line bad', onclick: emptyTrash }, icon('trash'), 'Empty trash'));
  if (f && !f.isRoot) a.push(el('button', { class: 'line', onclick: () => editFolder(f) }, icon('pencil'), 'Edit folder'), el('button', { class: 'line bad', onclick: () => trashFolder(f) }, icon('trash'), 'Delete'));
  if (view === findInbox(s)?.id) { const p = r.map(i => [i, suggest(s, i)]).filter(x => x[1]); if (p.length) a.unshift(el('button', { class: 'main', onclick: () => sortInbox(p) }, icon('sparkles'), `Sort ${p.length} as suggested`)); }
  return a;
}
function selectAll() { results().forEach(i => sel.add(i.id)); render(); }
const sortInbox = p => act(async () => {
  const back = p.map(([i]) => i).sort((a, b) => a.index - b.index);
  for (const [i, f] of p) await chrome.bookmarks.move(i.id, { parentId: f.id });
  toast(`${plural(p.length)} sorted`, async () => { for (const b of back) await chrome.bookmarks.move(b.id, { parentId: b.parentId, index: b.index }); });
});
async function emptyTrash() {
  const t = s.folders.find(f => f.isTrash), n = s.items.filter(i => i.inTrash).length;
  if (await ask('Empty trash?', [el('p', {}, `This permanently deletes ${plural(n)}. It can’t be undone. If sync is on, they’re deleted on your other devices too.`)], 'Empty trash', true)) act(async () => { await chrome.bookmarks.removeTree(t.id); toast('Trash emptied'); });
}
async function editFolder(f) {
  const n = el('input', { type: 'text', value: f.title, required: true }), pick = iconPicker(folderIcons[f.id]), was = folderIcons[f.id];
  if (!await ask('Edit folder', [field('Name', n), pick.el], 'Save')) return;
  act(async () => {
    await chrome.bookmarks.update(f.id, { title: n.value.trim() }); await setFolderIcon(f.id, pick.value());
    toast('Folder updated', async () => { await chrome.bookmarks.update(f.id, { title: f.title }); await setFolderIcon(f.id, was); });
  });
}
function trashFolder(f) {
  act(async () => {
    const [n] = await chrome.bookmarks.get(f.id); await chrome.bookmarks.move(f.id, { parentId: await ensureTrash(s) }); view = 'all';
    toast(`${f.title} moved to trash`, () => chrome.bookmarks.move(f.id, { parentId: n.parentId, index: n.index }));
  });
}
$('newFolder').onclick = async () => {
  const n = el('input', { type: 'text', required: true, placeholder: 'Design inspiration' }), pick = iconPicker('');
  const cur = s.folders.find(f => f.id === view && !f.inTrash), p = el('select', {}, folderOptions(s, cur?.id || s.barId, folderIcons));
  if (await ask('New folder', [field('Name', n), pick.el, field('Inside', p)], 'Create folder')) act(async () => {
    const made = await chrome.bookmarks.create({ parentId: p.value, title: n.value.trim() });
    await setFolderIcon(made.id, pick.value()); collapsed.delete(p.value); view = made.id; toast('Folder created');
  });
};

function render() {
  rail();
  const r = results(), f = s.folders.find(x => x.id === view), v = VIEWS[view];
  $('heading').replaceChildren(...(f && folderIcons[f.id] ? [el('span', { class: 'emo' }, folderIcons[f.id]), ' '] : []), v ? v[0] : f.title);
  $('count').textContent = view === 'dupes' ? `${plural(dupes().length, 'page')} saved more than once` : plural(r.length);
  $('explain').textContent = v ? v[2] : view === findInbox(s)?.id && r.length ? 'Suggestions come from where you keep similar sites and tags. Nothing moves until you click.' : '';
  $('viewActions').replaceChildren(...actions(r));
  const c = new Map(); for (const i of r) for (const t of i.tags) c.set(t, (c.get(t) || 0) + 1);
  const top = [...c].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).filter(([t]) => !active.has(t)).slice(0, 30);
  $('tags').replaceChildren(...[...active].map(t => tagBtn(t)), ...top.map(([t, n]) => tagBtn(t, n)));
  for (const b of document.querySelectorAll('#layout button')) b.setAttribute('aria-pressed', String(b.dataset.l === layout));
  for (const b of document.querySelectorAll('#size button')) b.setAttribute('aria-pressed', String(b.dataset.s === size));
  $('size').hidden = layout !== 'grid'; $('sort').value = order;
  $('qclear').hidden = !q; $('qkey').hidden = !!q;
  io?.disconnect();
  io = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { io.unobserve(e.target); fill(e.target); } }, { rootMargin: '600px 0px' });
  const wrap = items => el('div', { class: layout === 'grid' ? 'grid ' + size : 'rows' }, items.map(row));
  let out;
  if (!r.length) out = [empty()];
  else if (view === 'dupes' && !q && !active.size) out = dupes().map(g => el('section', { class: 'group' }, el('header', {}, el('h3', {}, el('img', { alt: '', src: favicon(g[0].url, 32) }), g[0].host), el('button', { class: 'line', onclick: () => trash(g.slice(1)) }, icon('trash'), g.length === 2 ? 'Keep the first one' : `Keep the first, trash ${g.length - 1}`)), wrap(g)));
  else { out = [wrap(r.slice(0, limit))]; if (r.length > limit) out.push(el('button', { id: 'more', class: 'line', onclick: () => { limit += 200; render(); } }, `Show ${Math.min(200, r.length - limit)} more`)); }
  $('list').replaceChildren(...out); bulk();
}
function empty() {
  const box = (ico, title, text, ...more) => el('div', { class: 'empty' }, el('div', { class: 'badge' }, icon(ico)), el('strong', {}, title), el('p', {}, text), ...more);
  if (q || active.size) return box('search0', 'Nothing matches', 'Try fewer words, or remove a tag filter.', el('button', { class: 'line', onclick: () => { q = ''; $('q').value = ''; active.clear(); render(); } }, 'Clear search'));
  return ({
    dupes: () => box('copy', 'No duplicates', 'No page is saved twice. Nice and tidy.'),
    untagged: () => box('tag', 'Everything is tagged', 'Every bookmark has at least one tag.'),
    trash: () => box('trash', 'Trash is empty', 'Bookmarks you remove wait here until you empty it.'),
    all: () => box('bookmark', 'No bookmarks yet', 'Save a page with the Refile button in your toolbar, or bring in bookmarks from a file.', el('button', { class: 'main', onclick: () => $('file').click() }, icon('upload'), 'Import bookmarks'))
  }[view] || (() => box('folder', 'This folder is empty', 'Drag bookmarks onto its name in the sidebar, or choose it when you save a page.')))();
}

const chosen = () => s.items.filter(i => sel.has(i.id));
$('bulkMove').onchange = e => { if (e.target.value) move(chosen(), e.target.value); };
$('bulkTrash').onclick = () => trash(chosen());
$('bulkClear').onclick = () => { sel.clear(); render(); };
$('bulkTagForm').onsubmit = e => {
  e.preventDefault(); const add = cleanTags($('bulkTag').value), items = chosen(); if (!add.length) return;
  act(async () => {
    for (const i of items) await chrome.bookmarks.update(i.id, { title: makeTitle(i.name, [...new Set([...i.tags, ...add])]) });
    $('bulkTag').value = ''; toast(`Tagged ${plural(items.length)}`, async () => { for (const i of items) await chrome.bookmarks.update(i.id, { title: i.title }); });
  });
};
$('q').oninput = e => { q = e.target.value; limit = 200; render(); };
$('qclear').onclick = () => { q = ''; $('q').value = ''; render(); $('q').focus(); };
$('sort').onchange = e => { order = e.target.value; localStorage.setItem('refile.sort', order); render(); };
for (const b of document.querySelectorAll('#layout button')) b.onclick = () => { layout = b.dataset.l; localStorage.setItem('refile.layout', layout); render(); };
for (const b of document.querySelectorAll('#size button')) b.onclick = () => { size = b.dataset.s; localStorage.setItem('refile.size', size); render(); };
addEventListener('keydown', e => {
  if ($('dlg').open) return;
  const typing = e.target.matches('input,select,textarea'), mod = e.metaKey || e.ctrlKey;
  if ((e.key === '/' && !typing) || (mod && e.key.toLowerCase() === 'k')) { e.preventDefault(); $('q').focus(); $('q').select(); }
  else if (e.key === 'Escape') {
    if (e.target === $('q') && q) { q = ''; $('q').value = ''; render(); }
    else if (sel.size) { sel.clear(); render(); }
    else if (typing) e.target.blur();
  } else if (mod && e.key.toLowerCase() === 'a' && !typing) { e.preventDefault(); selectAll(); }
});
$('backup').onclick = async () => {
  const x = t => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const w = n => n.url ? `<DT><A HREF="${x(n.url)}" ADD_DATE="${Math.floor((n.dateAdded || 0) / 1000)}">${x(n.title)}</A>\n` : `<DT><H3${n.id === s.barId ? ' PERSONAL_TOOLBAR_FOLDER="true"' : ''}>${x(n.title)}</H3>\n<DL><p>\n${(n.children || []).map(w).join('')}</DL><p>\n`;
  const roots = (await chrome.bookmarks.getTree())[0].children;
  const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n${roots.map(w).join('')}</DL><p>\n`;
  const a = el('a', { href: URL.createObjectURL(new Blob([html], { type: 'text/html' })), download: `bookmarks-backup-${new Date().toISOString().slice(0, 10)}.html` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); toast('Backup saved to your downloads');
};
async function mergeImport(nodes, add, skipped) {
  // One folder per path; where Chrome has two (on this device and in your account), use the synced one.
  const byPath = new Map();
  for (const f of s.folders) if (!f.inTrash) { const k = f.label.toLowerCase(), o = byPath.get(k); if (!o || (f.syncing && !o.syncing)) byPath.set(k, f); }
  const fresh = [], into = new Set(); let inNew = 0;
  const plan = (ns, path, isNew) => { for (const n of ns) {
    if (n.url) { if (isNew) inNew++; else into.add(path); continue; }
    const p = path ? path + ' / ' + n.title : n.title, has = !isNew && byPath.has(p.toLowerCase());
    if (!has && !isNew) fresh.push(p.split(' / ').slice(1).join(' / '));
    plan(n.kids, p, !has);
  } };
  plan(nodes, '', false);
  const body = [el('p', {}, `${plural(add - inNew)} go into ${plural(into.size, 'folder')} you already have.${inNew ? ` ${plural(inNew)} go into ${plural(fresh.length, 'new folder')}:` : skipped}`)];
  if (fresh.length) body.push(el('ul', { class: 'newdirs' }, fresh.map(p => el('li', {}, p))));
  if (inNew && skipped) body.push(el('p', { style: 'margin-top:10px' }, skipped.trim()));
  if (!await ask(`Add ${plural(add)}?`, body, 'Add bookmarks')) return;
  act(async () => {
    const made = [], loose = [];
    const put = async (ns, parentId, path, isNew) => { for (const n of ns) {
      if (n.url) { const c = await chrome.bookmarks.create({ parentId, title: n.title, url: n.url }); if (!isNew) loose.push(c.id); continue; }
      const p = path ? path + ' / ' + n.title : n.title, have = !isNew && byPath.get(p.toLowerCase());
      if (have) { await put(n.kids, have.id, p, false); continue; }
      const c = await chrome.bookmarks.create({ parentId, title: n.title });
      if (!isNew) made.push(c.id);
      await put(n.kids, c.id, p, true);
    } };
    await put(nodes, null, '', false);
    toast(`Added ${plural(add)}`, async () => { const t = await ensureTrash(s); for (const id of [...loose, ...made]) await chrome.bookmarks.move(id, { parentId: t }); });
  });
}
$('import').onclick = () => $('file').click();
$('file').onchange = async e => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  const doc = new DOMParser().parseFromString(await file.text(), 'text/html'), have = new Set(live().map(i => urlKey(i.url))); let add = 0, skip = 0;
  const read = dl => [...dl.children].filter(d => d.tagName === 'DT').map(d => {
    const a = d.querySelector(':scope>a'), h = d.querySelector(':scope>h3');
    if (a) { const url = a.getAttribute('href') || '', k = urlKey(url); if (!/^(https?|file|chrome):/i.test(url) || have.has(k)) { skip++; return null; } have.add(k); add++; return { title: a.textContent, url }; }
    const sub = d.querySelector(':scope>dl'); return h && sub ? { title: h.textContent, kids: read(sub) } : null;
  }).filter(n => n && (n.url || n.kids.length));
  const dl = doc.querySelector('dl'), nodes = dl ? read(dl) : [];
  if (!add) return toast(skip ? 'Nothing new in that file. You already have everything in it.' : 'No bookmarks found. Choose a bookmarks file exported from Chrome.');
  const skipped = skip ? ` ${skip} will be skipped because you already have them or they aren’t web links.` : '';
  // A file laid out like your own bookmarks (its top folders are Bookmarks bar, Other bookmarks…)
  // fills the folders you already have, matched by their path, and creates only the missing ones.
  const roots = new Set(s.folders.filter(f => f.isRoot).map(f => f.title.toLowerCase()));
  if (nodes.every(n => n.kids && roots.has(n.title.toLowerCase()))) return mergeImport(nodes, add, skipped);
  if (!await ask(`Add ${plural(add)}?`, [el('p', {}, `They go into a new folder under Other bookmarks.${skipped}`)], 'Add bookmarks')) return;
  act(async () => {
    const top = await chrome.bookmarks.create({ parentId: s.otherId, title: 'Added from ' + file.name.replace(/\.html?$/i, '') });
    const put = async (ns, parentId) => { for (const n of ns) { const c = await chrome.bookmarks.create({ parentId, title: n.title, url: n.url }); if (n.kids) await put(n.kids, c.id); } };
    await put(nodes, top.id); view = top.id; toast(`Added ${plural(add)}`, async () => { await chrome.bookmarks.move(top.id, { parentId: await ensureTrash(s) }); });
  });
};
let t; const later = () => { if (busy) return; clearTimeout(t); t = setTimeout(() => { if (!busy && !$('dlg').open) reload(); }, 150); };
for (const ev of ['onCreated', 'onRemoved', 'onChanged', 'onMoved']) chrome.bookmarks[ev].addListener(later);
$('dlg').addEventListener('close', () => setTimeout(later, 50));
fillIcons();
// Chrome only grants new permissions after the extension is reloaded; until then, keep the organiser working without covers.
if (chrome.storage?.local) {
  // Version 2 waits for pages to finish loading; drop covers taken before that so they're retaken.
  if (((await chrome.storage.local.get('refile.coverVersion'))['refile.coverVersion'] || 1) < 2) {
    const all = chrome.storage.local.getKeys ? await chrome.storage.local.getKeys() : Object.keys(await chrome.storage.local.get(null));
    await chrome.storage.local.remove(all.filter(k => /^[pf]:/.test(k)));
    await chrome.storage.local.set({ 'refile.coverVersion': 2 });
  }
  folderIcons = (await chrome.storage.local.get('refile.folderIcons'))['refile.folderIcons'] || {};
  covers = await coverKeys();
  watchCovers(covers, keys => {
    for (const box of document.querySelectorAll('.shot')) if (keys.includes(coverKey(box.dataset.url))) fill(box);
  });
} else {
  covers = null;
  setTimeout(() => toast('Covers need Refile to be reloaded: open chrome://extensions and click the reload arrow on Refile.'), 300);
}
await reload();
