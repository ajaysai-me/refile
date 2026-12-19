import { load, ensureInbox, findInbox, cleanTags, makeTitle, urlKey, hostOf, suggest, el, folderOptions } from './lib.js';
import { grab, keepShot } from './preview.js';
import { fillIcons } from './icons.js';
fillIcons();
const $ = id => document.getElementById(id);
const say = t => { $('state').textContent = t; $('state').hidden = false; };
$('open').onclick = async () => { await chrome.tabs.create({ url: chrome.runtime.getURL('manager.html') }); window.close(); };
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const s = await load();
const canSave = /^(https?|file):/.test(tab?.url || '');
let existing = null, picked = false;
// Take the grid picture now, while the page is still in view.
const shot = canSave ? grab(tab.windowId).catch(() => null) : null;
// Preview of the page being saved, from that same screenshot.
$('host').textContent = canSave ? hostOf(tab.url) : 'This page can’t be saved';
if (tab?.url) $('fav').src = chrome.runtime.getURL(`/_favicon/?size=32&pageUrl=${encodeURIComponent(tab.url)}`);
shot?.then(pic => { if (pic) { $('thumb').style.backgroundImage = `url("${pic}")`; $('thumb').classList.add('ready'); } });
if (!canSave) { say('Chrome pages like this one can’t be saved. Open a website first.'); for (const e of $('form').elements) if (e.id !== 'open') e.disabled = true; }
else {
  existing = s.items.find(i => !i.inTrash && urlKey(i.url) === urlKey(tab.url));
  $('name').value = existing ? existing.name : tab.title || hostOf(tab.url);
  $('tags').value = existing ? existing.tags.join(' ') : '';
  if (existing) { say(`Already saved in ${existing.folder.split(' / ').pop()}. Saving will update it.`); $('save').firstChild.textContent = 'Update '; }
}
const inbox = findInbox(s);
if (!inbox && !existing) $('folder').append(el('option', { value: '' }, 'Inbox (new)'));
const icons = chrome.storage?.local ? (await chrome.storage.local.get('refile.folderIcons'))['refile.folderIcons'] || {} : {};
$('folder').append(...folderOptions(s, existing?.parentId || inbox?.id, icons));
$('folder').onchange = () => { picked = true; refresh(); };
const freq = new Map();
for (const i of s.items) if (!i.inTrash) for (const t of i.tags) freq.set(t, (freq.get(t) || 0) + 1);
const top = [...freq].sort((a, b) => b[1] - a[1]).slice(0, 12).map(x => x[0]);
function refresh() {
  const tags = cleanTags($('tags').value);
  $('chips').replaceChildren(...top.map(t => el('button', { type: 'button', 'aria-pressed': String(tags.includes(t)), disabled: !canSave, onclick: () => {
    $('tags').value = (tags.includes(t) ? tags.filter(x => x !== t) : [...tags, t]).join(' '); refresh(); } }, '#' + t)));
  const f = canSave && !existing && !picked && suggest(s, { id: '', host: hostOf(tab.url), tags });
  $('hint').hidden = !f || f.id === $('folder').value;
  if (f) { $('hint').textContent = `✦ Put it in ${icons[f.id] ? icons[f.id] + ' ' : ''}${f.title} instead`; $('hint').onclick = () => { $('folder').value = f.id; picked = true; refresh(); }; }
}
$('tags').oninput = refresh; refresh();
$('form').onsubmit = async e => {
  e.preventDefault(); $('save').disabled = true;
  try {
    const note = $('note').value.trim(), title = makeTitle($('name').value.trim() + (note ? ' - ' + note : ''), cleanTags($('tags').value));
    const parentId = $('folder').value || await ensureInbox(s);
    if (existing) { await chrome.bookmarks.update(existing.id, { title }); if (existing.parentId !== parentId) await chrome.bookmarks.move(existing.id, { parentId }); }
    else await chrome.bookmarks.create({ parentId, title, url: tab.url });
    const pic = await shot;
    if (pic) await keepShot(tab.url, pic).catch(() => {});
    say(existing ? '✓ Updated' : '✓ Saved to Refile'); setTimeout(() => window.close(), 700);
  } catch (err) { say('Chrome couldn’t save this: ' + err.message); $('save').disabled = false; }
};
addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !$('save').disabled) { e.preventDefault(); $('form').requestSubmit(); } });
$('note').focus();
