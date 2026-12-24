const API = 'https://offside.st/api/v1/public/matches';
const $ = id => document.getElementById(id);
let matches = [], fetchedAt = 0, retryAt = 0, sport = 'all', query = '', current = null, returnKey = null;

function button(text, onClick) {
  const b = document.createElement('button');
  b.textContent = text; b.onclick = onClick;
  return b;
}

async function load() {
  const now = Date.now();
  if (now - fetchedAt < 30000 || now < retryAt) return;
  fetchedAt = now;
  try {
    const res = await fetch(API);
    if (res.status === 429 || res.status === 503)
      retryAt = now + 1000 * (Number(res.headers.get('Retry-After')) || 60);
    if (!res.ok) throw new Error(res.status);
    matches = (await res.json()).matches;
    render();
  } catch (e) {
    if (!matches.length) $('msg').textContent = 'Can’t load matches. Check the TV’s connection. Retrying shortly.';
  }
}

const ORDER = ['football', 'basketball', 'mma', 'boxing', 'motorsport', 'american football'];
const rank = v => (ORDER.indexOf(v) + 1) || 99;
const leagueRank = l => /^(english )?premier league$/i.test(l) ? 0 : /^(uefa )?champions league$/i.test(l) ? 1 : 2;
const compare = (a, b) => rank(a.sport) - rank(b.sport) || leagueRank(a.league) - leagueRank(b.league)
  || (b.status === 'live') - (a.status === 'live') || a.starts_at.localeCompare(b.starts_at);

const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} }
};

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

// Lazy-load offscreen posters/logos only when near the viewport (avoid eager TV memory/network spikes)
const imgObserver = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    const img = entry.target;
    if (img.dataset.src) {
      img.src = img.dataset.src;
      delete img.dataset.src;
    }
    imgObserver.unobserve(img);
  }
}, { rootMargin: '120px 220px' }) : null;

function setImageSource(img, src, eager) {
  if (img._targetSrc === src) return;
  img._targetSrc = src;
  if (eager || !imgObserver) {
    delete img.dataset.src;
    imgObserver?.unobserve(img);
    img.src = src;
  } else {
    img.removeAttribute('src');
    img.dataset.src = src;
    imgObserver.observe(img);
  }
}

function image(src, cls, eager = false) {
  const i = el('img', cls);
  i.alt = '';
  i.decoding = 'async';
  if (eager) i.fetchPriority = 'high';
  i.onerror = () => { imgObserver?.unobserve(i); i.remove(); };
  setImageSource(i, src, eager);
  return i;
}

// Countdown only appears in the last hour before kickoff; skip DOM writes when unchanged
function status(badge) {
  const start = Date.parse(badge.dataset.start), left = Math.ceil((start - Date.now()) / 1000);
  const live = badge.dataset.live === '1';
  if (badge.classList.contains('live') !== live) badge.classList.toggle('live', live);
  const text = live ? 'Live'
    : left <= 0 ? 'Starting'
    : left <= 3600 ? `Starts in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
    : new Date(start).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  if (badge.textContent !== text) badge.textContent = text;
}

function syncLogos(container, urls, eager) {
  const key = urls.join('|');
  if (container._logoKey === key) return;
  container._logoKey = key;
  container.replaceChildren(...urls.map(u => image(u, '', eager)));
}

function updateCard(b, m, eager) {
  b._match = m;
  let art = b._art && b._art.isConnected ? b._art : null;
  b._art = art;
  if (m.poster) {
    if (!art) {
      art = image(m.poster, 'art', eager);
      b.prepend(art);
      b._art = art;
    } else if (art._targetSrc !== m.poster) {
      setImageSource(art, m.poster, eager);
    }
  } else if (art) {
    imgObserver?.unobserve(art);
    art.remove();
    b._art = null;
  }

  const live = m.status === 'live' ? '1' : '0';
  if (b._badge.dataset.start !== m.starts_at) b._badge.dataset.start = m.starts_at;
  if (b._badge.dataset.live !== live) b._badge.dataset.live = live;
  status(b._badge);

  syncLogos(b._logos, [m.home_logo, m.away_logo].filter(Boolean), eager);
  if (b._title.textContent !== m.title) b._title.textContent = m.title;
  if (b._meta.textContent !== m.league) b._meta.textContent = m.league;
}

function createCard(m, key, cls = 'card', eager = false) {
  const b = button('', () => open(b._match));
  b.className = cls;
  b.dataset.key = key;
  const body = el('span', 'body');
  const logos = el('span', 'logos');
  const badge = el('span', 'badge');
  const title = el('strong', '');
  const meta = el('span', 'meta');
  body.append(badge, logos, title, meta);
  b.append(el('span', 'shade'), body);
  b._badge = badge;
  b._logos = logos;
  b._title = title;
  b._meta = meta;
  b._art = null;
  updateCard(b, m, eager);
  return b;
}

// Reconcile a row in place to keep DOM nodes, focus, and horizontal scrollLeft intact
function syncRow(section, title, list) {
  if (section._heading.textContent !== title) section._heading.textContent = title;
  const r = section._row;
  const existing = new Map();
  for (const child of r.children) existing.set(child.dataset.key, child);

  const desiredKeys = new Set();
  let cursor = r.firstElementChild;
  for (const m of list) {
    const k = title + ':' + m.slug;
    if (desiredKeys.has(k)) continue;
    desiredKeys.add(k);
    let c = existing.get(k);
    if (c) {
      updateCard(c, m, false);
    } else {
      c = createCard(m, k, 'card', false);
    }
    if (c !== cursor) r.insertBefore(c, cursor);
    else cursor = cursor.nextElementSibling;
  }

  for (const [k, node] of existing) {
    if (!desiredKeys.has(k)) {
      if (node._art) imgObserver?.unobserve(node._art);
      node.remove();
    }
  }
}

function createRowSection(title) {
  const s = el('section');
  s.dataset.rowId = 'row:' + title;
  const h = el('h2', '', title);
  const r = el('div', 'row');
  s.append(h, r);
  s._heading = h;
  s._row = r;
  return s;
}

function syncFilters(sports) {
  const container = $('filters');
  const desired = ['all', ...sports];
  const existing = new Map();
  for (const child of container.children) existing.set(child.dataset.key, child);

  const desiredKeys = new Set();
  let cursor = container.firstElementChild;
  for (const s of desired) {
    const k = 's:' + s;
    desiredKeys.add(k);
    let b = existing.get(k);
    if (!b) {
      b = button(s, () => { sport = s; render(); });
      b.dataset.key = k;
    }
    const isOn = s === sport;
    if (b.classList.contains('on') !== isOn) b.classList.toggle('on', isOn);
    if (b !== cursor) container.insertBefore(b, cursor);
    else cursor = cursor.nextElementSibling;
  }

  for (const [k, node] of existing) {
    if (!desiredKeys.has(k)) node.remove();
  }
}

function syncHero(featured) {
  const hero = $('hero');
  const existing = hero.firstElementChild;
  if (!featured) {
    if (existing) {
      if (existing._art) imgObserver?.unobserve(existing._art);
      existing.remove();
    }
    return;
  }
  const key = 'hero:' + featured.slug;
  if (existing && existing.dataset.key === key) {
    updateCard(existing, featured, true);
  } else {
    if (existing?._art) imgObserver?.unobserve(existing._art);
    hero.replaceChildren(createCard(featured, key, '', true));
  }
}

const rowMemory = new Map();

function rememberElement(target) {
  const info = getRowForElement(target);
  if (!info) return;
  rowMemory.set(info.id, target.dataset.key || info.items.indexOf(target));
}

function render() {
  const active = document.activeElement;
  const activeRowInfo = !current && active && active !== document.body ? getRowForElement(active) : null;
  const activeKey = active?.dataset?.key;
  const activeIdx = activeRowInfo ? activeRowInfo.items.indexOf(active) : -1;

  const sports = [...new Set(matches.map(m => m.sport))].sort((a, b) => rank(a) - rank(b));
  syncFilters(sports);

  const list = matches.filter(m => (sport === 'all' || m.sport === sport)
    && `${m.title} ${m.league}`.toLowerCase().includes(query)).sort(compare);
  const featured = !query && (list.find(m => m.status === 'live' && m.has_stream) || list[0]);
  syncHero(featured);

  const rowSpecs = [];
  if (!query && sport === 'all') {
    const last = list.filter(m => m.slug === store.get('last'));
    const soon = list.filter(m => m.status !== 'live' && Date.parse(m.starts_at) - Date.now() < 3600000);
    if (last.length) rowSpecs.push(['Jump back in', last]);
    if (soon.length) rowSpecs.push(['Starting soon', soon]);
  }
  for (const s of sports) {
    const group = list.filter(m => m.sport === s);
    if (group.length) rowSpecs.push([s, group]);
  }

  const rowsEl = $('rows');
  const existingRows = new Map();
  for (const s of rowsEl.children) existingRows.set(s.dataset.rowId, s);

  const desiredRowIds = new Set();
  let cursor = rowsEl.firstElementChild;
  for (const [title, group] of rowSpecs) {
    const rid = 'row:' + title;
    desiredRowIds.add(rid);
    let section = existingRows.get(rid);
    if (!section) section = createRowSection(title);
    syncRow(section, title, group);
    if (section !== cursor) rowsEl.insertBefore(section, cursor);
    else cursor = cursor.nextElementSibling;
  }

  for (const [rid, node] of existingRows) {
    if (!desiredRowIds.has(rid)) {
      for (const c of node._row.children) {
        if (c._art) imgObserver?.unobserve(c._art);
      }
      node.remove();
    }
  }

  const msgText = list.length ? '' : query ? 'No matches found. Try another team or league.' : 'No matches right now.';
  if ($('msg').textContent !== msgText) $('msg').textContent = msgText;

  // Preserve focus without scrolling; if focused element disappeared, move to neighbor cleanly
  if (!current && (!document.activeElement || !document.body.contains(document.activeElement) || document.activeElement === document.body)) {
    const preferredKey = activeKey || returnKey;
    returnKey = null;
    let target = preferredKey ? document.querySelector(`[data-key="${CSS.escape(preferredKey)}"]`) : null;
    if (!target && activeRowInfo) {
      const refreshed = getNavRows().find(r => r.id === activeRowInfo.id);
      if (refreshed?.items.length) {
        target = refreshed.items[Math.min(Math.max(0, activeIdx), refreshed.items.length - 1)];
      }
    }
    if (!target) target = document.querySelector('#hero button, #filters button');
    target?.focus({ preventScroll: true });
  }
}

const nativeUI = window.Capacitor?.Plugins?.HomeSportUI;
let isTv = !window.matchMedia?.('(pointer: coarse)').matches;
document.documentElement.dataset.tv = isTv ? '1' : '0';
nativeUI?.isTv?.().then(res => {
  if (typeof res?.isTv === 'boolean') {
    isTv = res.isTv;
    document.documentElement.dataset.tv = isTv ? '1' : '0';
  }
}).catch(() => {});

function syncSystemBars(mode) {
  nativeUI?.setTheme?.({ mode }).catch?.(() => {});
}

function setTheme(t) {
  document.documentElement.dataset.theme = t;
  $('theme').textContent = t === 'dark' ? 'Light mode' : 'Dark mode';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'dark' ? '#0f0b14' : '#f6f2f8');
  store.set('theme', t);
  if (!current) syncSystemBars(t);
}
$('theme').onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
setTheme(store.get('theme') || 'dark');
$('search').oninput = e => { query = e.target.value.trim().toLowerCase(); render(); };

// Track last focused item per row without triggering duplicate scrollIntoView jumps
addEventListener('focusin', e => {
  if (e.target.matches?.('button, input, #screen iframe')) rememberElement(e.target);
});

// Tick countdown badges every second while home is visible (no-op writes skipped inside status())
setInterval(() => {
  if (current || document.hidden) return;
  for (const b of document.querySelectorAll('.badge')) status(b);
}, 1000);

function play(url) {
  if (!url || !url.startsWith('https://offside.st/embed/')) {
    $('screen').textContent = 'Starting soon. Go back and open it again closer to kickoff.';
    return;
  }
  // Official player, unsandboxed and uncovered, as the API rules require
  const f = document.createElement('iframe');
  f.allow = 'autoplay; fullscreen; picture-in-picture; encrypted-media';
  f.allowFullscreen = true;
  f.referrerPolicy = 'strict-origin-when-cross-origin';
  f.src = url;
  $('screen').replaceChildren(f);
  f.focus({ preventScroll: true });
}

function updateFullscreenButton() {
  const btn = $('fs-btn');
  if (btn) btn.textContent = document.fullscreenElement ? 'Exit full' : 'Fullscreen';
}
document.addEventListener('fullscreenchange', updateFullscreenButton);

function toggleFullscreen() {
  if (document.fullscreenElement) {
    document.exitFullscreen?.().catch?.(() => {});
    return;
  }
  const target = $('screen').querySelector('iframe') || $('screen');
  target.requestFullscreen?.().catch?.(() => {});
}

function open(m) {
  returnKey = document.activeElement?.dataset?.key || null;
  current = m; store.set('last', m.slug);
  $('home').hidden = true; $('player').hidden = false;
  syncSystemBars('player');
  const sourceButtons = [];
  const selectSource = (btn, url) => {
    for (const b of sourceButtons) b.classList.toggle('on', b === btn);
    play(url);
  };
  for (const s of (m.sources || [])) {
    const b = button(s.name, () => selectSource(b, s.embed_url));
    sourceButtons.push(b);
  }
  const barItems = [button('Back', close), ...sourceButtons];
  if (!isTv && document.fullscreenEnabled) {
    const fsBtn = button('Fullscreen', toggleFullscreen);
    fsBtn.id = 'fs-btn';
    barItems.push(fsBtn);
  }
  $('bar').replaceChildren(...barItems);
  const initial = sourceButtons.find((_, i) => m.sources[i].embed_url === m.embed_url) || sourceButtons[0];
  initial?.classList.add('on');
  $('bar').firstChild.focus({ preventScroll: true });
  play(m.embed_url);
}

function close() {
  if (document.fullscreenElement) {
    document.exitFullscreen?.().catch?.(() => {});
  }
  current = null; $('screen').replaceChildren();
  $('player').hidden = true; $('home').hidden = false;
  syncSystemBars(document.documentElement.dataset.theme || 'dark');
  render(); load();
}

// Structured row list for predictable, O(1) Left/Right/Up/Down D-pad navigation
function getNavRows() {
  if (current) {
    const rows = [];
    const iframe = $('screen').querySelector('iframe');
    if (iframe) rows.push({ id: 'screen', container: $('screen'), items: [iframe], horizontal: false });
    const barItems = [...$('bar').querySelectorAll('button')];
    if (barItems.length) rows.push({ id: 'bar', container: $('bar'), items: barItems, horizontal: true });
    return rows;
  }

  const rows = [];
  const headerItems = [...document.querySelectorAll('header button, header input')].filter(el => el.offsetParent);
  if (headerItems.length) rows.push({ id: 'header', container: document.querySelector('header'), items: headerItems, horizontal: true });

  const heroBtn = $('hero').querySelector('button');
  if (heroBtn) rows.push({ id: 'hero', container: $('hero'), items: [heroBtn], horizontal: false });

  for (const section of $('rows').children) {
    const items = [...section._row.children];
    if (items.length) rows.push({ id: section.dataset.rowId, container: section._row, section, items, horizontal: true });
  }
  return rows;
}

function getRowForElement(target) {
  if (!target) return null;
  const rows = getNavRows();
  return rows.find(r => r.items.includes(target)) || null;
}

// Perform at most one horizontal and one vertical scroll, and only when the item is out of comfortable view
function scrollItemIntoView(target, row, instant) {
  const behavior = instant ? 'auto' : 'smooth';

  if (row.horizontal && row.container && row.container.scrollWidth > row.container.clientWidth + 1) {
    const c = row.container;
    const pad = 20;
    const itemLeft = target.offsetLeft;
    const itemRight = itemLeft + target.offsetWidth;
    const viewLeft = c.scrollLeft + pad;
    const viewRight = c.scrollLeft + c.clientWidth - pad;
    if (itemLeft < viewLeft) {
      c.scrollTo({ left: Math.max(0, itemLeft - pad), behavior });
    } else if (itemRight > viewRight) {
      c.scrollTo({ left: itemRight - c.clientWidth + pad, behavior });
    }
  }

  if (current) return;

  // Vertical scroll: frame the whole section (heading + row) when switching rows, not on pure Left/Right if already visible
  const block = row.section || row.container || target;
  const rect = block.getBoundingClientRect();
  const topPad = 20;
  const bottomPad = 28;
  const vh = window.innerHeight;
  if (rect.top < topPad) {
    const nextY = Math.max(0, window.scrollY + rect.top - topPad);
    window.scrollTo({ top: nextY, behavior });
  } else if (rect.bottom > vh - bottomPad) {
    const maxDelta = rect.top - topPad;
    const needed = rect.bottom - (vh - bottomPad);
    const delta = Math.min(needed, Math.max(0, maxDelta));
    if (delta > 1) window.scrollTo({ top: window.scrollY + delta, behavior });
  }
}

function pickFromRow(row, fromEl) {
  const remembered = rowMemory.get(row.id);
  if (remembered !== undefined) {
    if (typeof remembered === 'string') {
      const match = row.items.find(el => el.dataset.key === remembered);
      if (match) return match;
    } else if (typeof remembered === 'number' && row.items[remembered]) {
      return row.items[remembered];
    }
  }
  if (!fromEl || row.items.length === 1) return row.items[0];
  const r = fromEl.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  let best = row.items[0], bestDist = Infinity;
  for (const item of row.items) {
    const ir = item.getBoundingClientRect();
    const d = Math.abs(ir.left + ir.width / 2 - cx);
    if (d < bestDist) { bestDist = d; best = item; }
  }
  return best;
}

let lastRepeatAt = 0;
addEventListener('keydown', e => {
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!dir) return;

  const active = document.activeElement;
  if (active?.id === 'search' && dir[0]) return;
  e.preventDefault();

  // Throttle rapid key-repeat events on slower TV WebViews so scrolls never queue up
  if (e.repeat) {
    const now = performance.now();
    if (now - lastRepeatAt < 65) return;
    lastRepeatAt = now;
  }

  const rows = getNavRows();
  if (!rows.length) return;

  if (!active || active === document.body) {
    const first = rows[0].items[0];
    first.focus({ preventScroll: true });
    scrollItemIntoView(first, rows[0], e.repeat);
    return;
  }

  const rowIdx = rows.findIndex(r => r.items.includes(active));
  if (rowIdx === -1) {
    const first = rows[0].items[0];
    first.focus({ preventScroll: true });
    scrollItemIntoView(first, rows[0], e.repeat);
    return;
  }

  const row = rows[rowIdx];
  let nextRow = row;
  let target = null;

  if (dir[0]) {
    // Left / Right strictly within the current row (clamped at ends)
    const idx = row.items.indexOf(active);
    const nextIdx = idx + dir[0];
    if (nextIdx < 0 || nextIdx >= row.items.length) return;
    target = row.items[nextIdx];
  } else {
    // Up / Down between header, hero, and rows, remembering last focused card in each row
    rememberElement(active);
    const nextRowIdx = rowIdx + dir[1];
    if (nextRowIdx < 0 || nextRowIdx >= rows.length) return;
    nextRow = rows[nextRowIdx];
    target = pickFromRow(nextRow, active);
  }

  if (!target || target === active) return;
  rowMemory.set(nextRow.id, target.dataset.key || nextRow.items.indexOf(target));
  target.focus({ preventScroll: true });
  scrollItemIntoView(target, nextRow, e.repeat);
});

window.Capacitor?.Plugins?.App?.addListener('backButton', () => {
  if (document.fullscreenElement) document.exitFullscreen?.().catch?.(() => {});
  else if (!current) window.Capacitor.Plugins.App.exitApp();
  else if (isTv && document.activeElement?.tagName === 'IFRAME') $('bar').firstChild.focus({ preventScroll: true });
  else close();
});

load();
setInterval(() => { if (!current && !document.hidden) load(); }, 30000);
