// When you open a bookmarked page that has no cover (or one over 30 days old),
// screenshots that tab once it has fully loaded and no pop-up is open, so covers
// show what you see, signed in. Nothing on the page is changed. No window opens.
import { load, urlKey } from './lib.js';
import { grab, keepShot, coverKey } from './preview.js';
const REFRESH = 30 * 864e5;
let marked = null;
const pending = new Map();

const bookmarked = async () => marked ??= new Set((await load()).items.filter(i => !i.inTrash).map(i => urlKey(i.url)));
for (const e of ['onCreated', 'onRemoved', 'onChanged', 'onMoved']) chrome.bookmarks[e].addListener(() => { marked = null; });

const soon = tabId => { clearTimeout(pending.get(tabId)); pending.set(tabId, setTimeout(() => { pending.delete(tabId); visit(tabId); }, 1500)); };
chrome.tabs.onUpdated.addListener((tabId, info, tab) => { if (info.status === 'complete' && tab.active) soon(tabId); });
chrome.tabs.onActivated.addListener(({ tabId }) => soon(tabId));
chrome.bookmarks.onCreated.addListener(async (id, node) => {
  if (!node.url) return;
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab?.url && urlKey(tab.url) === urlKey(node.url)) soon(tab.id);
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Waits until the page is ready (see ready.js); nothing on the page is changed.
async function settle(tabId) {
  try { await chrome.scripting.executeScript({ target: { tabId }, files: ['ready.js'] }); } catch { return null; }
  for (let i = 0; i < 30; i++) {
    const [{ result } = {}] = await chrome.scripting.executeScript({ target: { tabId }, func: () => refileReady(false) }).catch(() => []);
    if (!result) return null;          // page closed, navigated away, or can't be scripted
    if (result.done) return result;
    await sleep(500);
  }
  return null;
}

async function visit(tabId) {
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch { return; }
  if (!tab.active || tab.status !== 'complete' || tab.incognito || !/^https?:/.test(tab.url || '')) return;
  if (!(await bookmarked()).has(urlKey(tab.url))) return;
  const k = coverKey(tab.url), { [k]: c } = await chrome.storage.local.get(k);
  if (c && Date.now() - c.t < REFRESH) return;
  try {
    const ready = await settle(tabId);
    if (!ready?.top || ready.blocked) return; // scrolled down, or a pop-up is open: leave it to shot-scraper
    if ((await chrome.windows.get(tab.windowId)).state === 'minimized') return;
    const shot = await grab(tab.windowId), now = await chrome.tabs.get(tabId);
    if (shot && now.active && now.url === tab.url) await keepShot(tab.url, shot);
  } catch {}
}

