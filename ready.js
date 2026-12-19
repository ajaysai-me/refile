// Decides when a page is ready for its cover screenshot, and finds pop-ups
// (cookie banners, consent walls, newsletter and other modals) covering it.
// Used in two places:
//  - shot-scraper (native/refile-shots.py) polls refileReady(true) in its own
//    throwaway browser; there, pop-ups are removed before the screenshot.
//  - background.js polls refileReady(false) in your own tab; there nothing is
//    changed, and the screenshot is skipped while a pop-up is open.

// Ready = finished loading, not a bot check, fonts and on-screen images in,
// no pop-up left, and nothing changed or downloaded for a full second.
// Pages that never settle (animations, live feeds) count as ready after 12 seconds.
function refileReady(tidy) {
  const now = Date.now();
  let s = window.__refileReady;
  if (!s) {
    s = window.__refileReady = { start: now, last: now, n: 0, checked: 0, blocked: false };
    new MutationObserver(() => { s.last = Date.now(); })
      .observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  }
  const n = performance.getEntriesByType('resource').length;
  if (n !== s.n) { s.n = n; s.last = now; }
  if (now - s.checked > 400) { // looking for pop-ups is the slow part, so not on every poll
    s.checked = now;
    const found = refilePopups();
    if (tidy) for (const e of found) { if (e.tagName === 'DIALOG') e.close(); else e.remove(); }
    s.blocked = !tidy && found.length > 0;
  }
  const top = scrollY < 50, blocked = s.blocked;
  if (now - s.start > 12000) return { done: true, top, blocked };
  if (document.readyState !== 'complete' || document.fonts.status !== 'loaded') return { done: false, top, blocked };
  if (/^(just a moment|attention required|verify(ing)? you are human|checking your browser|one moment)/i.test(document.title.trim())) return { done: false, top, blocked };
  const onScreen = [...document.images].filter(i => { const r = i.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < innerHeight; });
  return { done: onScreen.every(i => i.complete) && now - s.last > 1000, top, blocked };
}

function refilePopups() {
  const found = new Set();
  // Consent tools most sites use.
  const known = '#onetrust-consent-sdk,#onetrust-banner-sdk,#CybotCookiebotDialog,#CybotCookiebotDialogBodyUnderlay,#didomi-host,'
    + '#qc-cmp2-container,.qc-cmp2-container,#truste-consent-track,.truste_overlay,#usercentrics-root,#usercentrics-cmp-ui,.osano-cm-window,'
    + '#iubenda-cs-banner,#cmpbox,#cmpbox2,.cmplz-cookiebanner,#cookie-law-info-bar,.cky-consent-container,.cky-overlay,'
    + '[id^="sp_message_container"],.fc-consent-root,.klaro,#hs-eu-cookie-confirmation,#cookiescript_injected,.cc-window,.cc-banner,'
    + '#termly-code-snippet-support,#ccc,#cookie-banner,#cookieBanner,#cookie-notice,#cookie-consent';
  document.querySelectorAll(known).forEach(e => found.add(e));
  document.querySelectorAll('dialog[open]').forEach(e => found.add(e));
  // Anything fixed on top of the page that looks like a pop-up.
  const W = innerWidth, H = innerHeight, area = W * H;
  const words = /cookie|consent|gdpr|newsletter|subscribe|modal|popup|pop-up|overlay|lightbox|interstitial|paywall|promo/i;
  const points = [];
  for (let x = 1; x < 6; x++) for (let y = 1; y < 6; y++) points.push([x * W / 6, y * H / 6]);
  points.push([W / 2, H - 20], [W / 4, H - 20], [3 * W / 4, H - 20], [60, H - 60], [W - 60, H - 60], [W / 2, 20]);
  // Look inside shadow DOM too (some pop-ups live there), and climb back out of it.
  const at = (x, y) => { let e = document.elementFromPoint(x, y); while (e?.shadowRoot) { const d = e.shadowRoot.elementFromPoint(x, y); if (!d || d === e) break; e = d; } return e; };
  const up = e => e.parentElement || (e.parentNode instanceof ShadowRoot ? e.parentNode.host : null);
  const closeWords = /^(close|dismiss|minimi[sz]e|no,? thanks|not now|maybe later|skip|×|✕|✖|x)\b/i;
  const seen = new Set();
  for (const [x, y] of points) {
    for (let e = at(x, y); e && e !== document.body && e !== document.documentElement; e = up(e)) {
      if (seen.has(e)) break;
      seen.add(e);
      const cs = getComputedStyle(e);
      if (cs.position !== 'fixed') continue;
      const r = e.getBoundingClientRect(), big = r.width * r.height > area * 0.5;
      const label = [e.id, e.getAttribute('class'), e.getAttribute('aria-label'), e.getAttribute('data-testid')].join(' ');
      const dialog = e.matches('[role=dialog],[role=alertdialog],[aria-modal=true]');
      const alpha = +((cs.backgroundColor.match(/rgba?\(([^)]+)\)/)?.[1].split(',')[3]) ?? 1);
      const dimmer = big && alpha > 0.05 && alpha < 0.95;           // a see-through backdrop behind a modal
      const cookieText = !big && /\bcookies?\b|\bconsent\b/i.test((e.innerText || '').slice(0, 1500));
      // A box floating below the top of the window with its own close button (promos, fundraisers, sign-up asks).
      const closable = !big && r.top > 10 && [...e.querySelectorAll('button,a,[role=button]')].some(b =>
        closeWords.test((b.innerText || '').trim()) || /close|dismiss/i.test(b.getAttribute('aria-label') || ''));
      if (dialog || words.test(label) || dimmer || cookieText || closable) found.add(e);
    }
  }
  return [...found].filter(e => e.isConnected);
}
