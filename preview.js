// Card covers: real screenshots of each website, kept in local storage.
// Sources: shot-scraper on this computer (through the helper that native/install.sh
// sets up), plus Chrome's own screenshot when you save a page or open a bookmarked one.
// Each cover is taken once and kept.
// Shared by the popup, the organiser and the background worker, so no DOM here.
import { urlKey } from './lib.js';
const mem = new Map();
const keyOf = url => 'p:' + urlKey(url);
const sleep = ms => new Promise(r => setTimeout(r, ms));
export const coverKey = keyOf;

// Which bookmarks already have a cover (keys only, so big images aren't loaded).
export async function coverKeys() {
  const keys = chrome.storage.local.getKeys ? await chrome.storage.local.getKeys() : Object.keys(await chrome.storage.local.get(null));
  return new Set(keys.filter(k => k.startsWith('p:')));
}
export const hasCover = (set, url) => set.has(keyOf(url));

// Resolves to the cover's data URL, or null.
export function preview(url) {
  if (!chrome.storage?.local) return Promise.resolve(null);
  const k = keyOf(url);
  if (!mem.has(k)) mem.set(k, chrome.storage.local.get(k).then(r => r[k]?.shot || null));
  return mem.get(k);
}
export async function keepShot(url, shot) {
  const k = keyOf(url);
  await chrome.storage.local.set({ [k]: { shot, t: Date.now() } });
  mem.set(k, Promise.resolve(shot));
}

// Crops an image to the card shape and returns a small JPEG data URL,
// or null if it is blank (a sleeping screen or an error page with nothing on it).
async function toCover(bmp) {
  const W = 640, H = 400, sw = Math.min(bmp.width, bmp.height * W / H), sh = sw * H / W;
  const c = new OffscreenCanvas(W, H), cg = c.getContext('2d');
  cg.fillStyle = '#fff'; cg.fillRect(0, 0, W, H);
  cg.drawImage(bmp, (bmp.width - sw) / 2, 0, sw, sh, 0, 0, W, H);
  const t = new OffscreenCanvas(64, 40), g = t.getContext('2d', { willReadFrequently: true });
  g.drawImage(c, 0, 0, 64, 40);
  const px = g.getImageData(0, 0, 64, 40).data;
  let lo = 255, hi = 0;
  for (let i = 0; i < px.length; i += 4) { const v = (px[i] + px[i + 1] + px[i + 2]) / 3; if (v < lo) lo = v; if (v > hi) hi = v; }
  if (hi - lo < 8) return null;
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.72 });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return 'data:image/jpeg;base64,' + btoa(bin);
}

// Screenshots the tab showing in a window (popup save, or a bookmarked page you open).
export async function grab(windowId) {
  const data = await chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 85 });
  return toCover(await createImageBitmap(await (await fetch(data)).blob()));
}

// shot-scraper: a headless browser on this computer opens the page (signed out,
// 1280×800) and returns a 640×400 JPEG. Runs through Chrome native messaging.
const HOST = 'com.refile.shots', RETRY = 7 * 864e5, PARALLEL = 2;
let running = 0, missing = false;
const waiting = [];
async function slot(fn) {
  if (running >= PARALLEL) await new Promise(r => waiting.push(r));
  running++;
  try { return await fn(); } finally { running--; waiting.shift()?.(); }
}
export const helperMissing = () => missing;
async function fromShotScraper(url) {
  if (missing || !/^https?:/.test(url) || !chrome.runtime.sendNativeMessage) return null;
  const f = 'f:' + urlKey(url), { [f]: failedAt = 0 } = await chrome.storage.local.get(f);
  if (Date.now() - failedAt < RETRY) return null; // pages it couldn't open (private, intranet) aren't tried again for a week
  let reply;
  try { reply = await slot(() => chrome.runtime.sendNativeMessage(HOST, { url })); }
  catch (e) { if (/not found|forbidden/i.test(e.message)) missing = true; return null; } // helper not installed yet
  const shot = reply?.ok ? await toCover(await createImageBitmap(await (await fetch(reply.data)).blob())) : null;
  if (shot) { await keepShot(url, shot); await chrome.storage.local.remove(f); }
  else await chrome.storage.local.set({ [f]: Date.now() });
  return shot;
}
// The organiser's way in: the kept cover, or a new one from shot-scraper.
export { fromShotScraper as screenshot };

// The page's share image (og:image / twitter:image), shown while the screenshot is
// being taken, and kept on the card if shot-scraper can't open the page.
// Read straight from the site without your cookies; only the image's address is stored.
const ogMem = new Map(), OG_PARALLEL = 4, MAX_HTML = 300000;
let ogRunning = 0;
const ogWaiting = [];
async function ogSlot(fn) {
  if (ogRunning >= OG_PARALLEL) await new Promise(r => ogWaiting.push(r));
  ogRunning++;
  try { return await fn(); } finally { ogRunning--; ogWaiting.shift()?.(); }
}
export function shareImage(url) {
  const k = 'o:' + urlKey(url);
  if (!ogMem.has(k)) ogMem.set(k, (async () => {
    const { [k]: c } = await chrome.storage.local.get(k);
    if (c && (c.img || Date.now() - c.t < RETRY)) return c.img || null;
    if (!/^https?:/.test(url)) return null;
    let img;
    try { img = await ogSlot(() => readShareImage(url)); } catch { return null; } // offline or blocked: try again next time
    await chrome.storage.local.set({ [k]: { img, t: Date.now() } });
    return img || null;
  })());
  return ogMem.get(k);
}
async function readShareImage(url) {
  const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(10000) });
  if (!res.ok || !/html/i.test(res.headers.get('content-type') || '')) return '';
  // Only the <head> is needed, so stop reading once it ends.
  const reader = res.body.getReader(), dec = new TextDecoder();
  let html = '';
  while (html.length < MAX_HTML) {
    const { done, value } = await reader.read();
    if (done) break;
    html += dec.decode(value, { stream: true });
    if (/<\/head>/i.test(html.slice(-value.length - 7))) break;
  }
  reader.cancel().catch(() => {});
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const sel of ['meta[property="og:image:secure_url"]', 'meta[property="og:image"]', 'meta[name="og:image"]', 'meta[name="twitter:image"]', 'meta[name="twitter:image:src"]', 'meta[property="twitter:image"]', 'link[rel="image_src"]']) {
    const e = doc.querySelector(sel), v = (e?.getAttribute('content') || e?.getAttribute('href') || '').trim();
    if (!v) continue;
    try { const u = new URL(v, res.url); if (/^https?:$/.test(u.protocol)) return u.href; } catch {}
  }
  return '';
}
// A share image that won't load (hotlink-blocked, gone): don't try it again for a week.
export async function dropShareImage(url) {
  const k = 'o:' + urlKey(url);
  ogMem.set(k, Promise.resolve(null));
  await chrome.storage.local.set({ [k]: { img: '', t: Date.now() } });
}

// Keeps `set` in step when covers are added anywhere; calls back with the changed keys.
export function watchCovers(set, cb) {
  chrome.storage.onChanged.addListener((ch, area) => {
    const ks = area === 'local' ? Object.keys(ch).filter(k => k.startsWith('p:')) : [];
    if (!ks.length) return;
    for (const k of ks) { mem.delete(k); ch[k].newValue ? set.add(k) : set.delete(k); }
    cb(ks);
  });
}
