const API = 'https://offside.st/api/v1/public/matches';
const $ = id => document.getElementById(id);
let matches = [], fetchedAt = 0, retryAt = 0, sport = 'all', query = '', current = null;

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

function image(src, cls) {
  const i = el('img', cls);
  i.alt = ''; i.loading = 'lazy'; i.onerror = () => i.remove(); i.src = src;
  return i;
}

// Countdown only appears in the last hour before kickoff
function status(badge) {
  const start = Date.parse(badge.dataset.start), left = Math.ceil((start - Date.now()) / 1000);
  const live = badge.dataset.live === '1';
  badge.classList.toggle('live', live);
  badge.textContent = live ? 'Live'
    : left <= 0 ? 'Starting'
    : left <= 3600 ? `Starts in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
    : new Date(start).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

function card(m, key, cls = 'card') {
  const b = button('', () => open(m));
  b.className = cls; b.dataset.key = key + m.slug;
  if (m.poster) b.append(image(m.poster, 'art'));
  const body = el('span', 'body'), logos = el('span', 'logos'), badge = el('span', 'badge');
  logos.append(...[m.home_logo, m.away_logo].filter(Boolean).map(u => image(u)));
  badge.dataset.start = m.starts_at; badge.dataset.live = m.status === 'live' ? '1' : '0';
  status(badge);
  body.append(badge, logos, el('strong', '', m.title), el('span', 'meta', m.league));
  b.append(el('span', 'shade'), body);
  return b;
}

function row(title, list) {
  const s = el('section'), r = el('div', 'row');
  r.append(...list.map(m => card(m, title)));
  s.append(el('h2', '', title), r);
  return s;
}

function render() {
  const key = document.activeElement?.dataset.key;
  const sports = [...new Set(matches.map(m => m.sport))].sort((a, b) => rank(a) - rank(b));
  $('filters').replaceChildren(...['all', ...sports].map(s => {
    const b = button(s, () => { sport = s; render(); });
    b.dataset.key = 's:' + s; b.className = s === sport ? 'on' : '';
    return b;
  }));

  const list = matches.filter(m => (sport === 'all' || m.sport === sport)
    && `${m.title} ${m.league}`.toLowerCase().includes(query)).sort(compare);
  const featured = !query && (list.find(m => m.status === 'live' && m.has_stream) || list[0]);
  $('hero').replaceChildren(...(featured ? [card(featured, 'hero', '')] : []));

  const rows = [];
  if (!query && sport === 'all') {
    const last = list.filter(m => m.slug === store.get('last'));
    const soon = list.filter(m => m.status !== 'live' && Date.parse(m.starts_at) - Date.now() < 3600000);
    if (last.length) rows.push(row('Jump back in', last));
    if (soon.length) rows.push(row('Starting soon', soon));
  }
  for (const s of sports) {
    const group = list.filter(m => m.sport === s);
    if (group.length) rows.push(row(s, group));
  }
  $('rows').replaceChildren(...rows);
  $('msg').textContent = list.length ? '' : query ? 'No matches found. Try another team or league.' : 'No matches right now.';

  if (!current && (key || document.activeElement === document.body))
    ([...document.querySelectorAll('[data-key]')].find(b => b.dataset.key === key)
      || document.querySelector('#hero button, #filters button'))?.focus();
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
addEventListener('focusin', e => e.target.scrollIntoView?.({ block: 'center', inline: 'nearest' }));
setInterval(() => document.querySelectorAll('.badge').forEach(status), 1000);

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
  f.focus();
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
  $('bar').firstChild.focus();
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

// Arrow keys move to the nearest button in that direction
addEventListener('keydown', e => {
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!dir) return;
  const active = document.activeElement;
  if (!active || active === document.body) {
    e.preventDefault();
    document.querySelector(current ? '#bar button' : '#hero button, #filters button')?.focus();
    return;
  }
  if (active.id === 'search' && dir[0]) return;
  e.preventDefault();
  const centre = el => { const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
  const [x, y] = centre(active);
  let best, score = Infinity;
  const targets = current ? 'button, input, #screen iframe' : 'button, input';
  for (const b of document.querySelectorAll(targets)) {
    if (b === active || !b.offsetParent) continue;
    const [bx, by] = centre(b);
    const ahead = (bx - x) * dir[0] + (by - y) * dir[1];
    const side = Math.abs((bx - x) * dir[1]) + Math.abs((by - y) * dir[0]);
    if (ahead > 5 && ahead + side * 3 < score) { best = b; score = ahead + side * 3; }
  }
  best?.focus();
});

window.Capacitor?.Plugins?.App?.addListener('backButton', () => {
  if (document.fullscreenElement) document.exitFullscreen?.().catch?.(() => {});
  else if (!current) window.Capacitor.Plugins.App.exitApp();
  else if (isTv && document.activeElement?.tagName === 'IFRAME') $('bar').firstChild.focus();
  else close();
});

load();
setInterval(() => { if (!current && !document.hidden) load(); }, 30000);
