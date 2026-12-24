const API = 'https://offside.st/api/v1/public/matches';
const ORDER = ['football', 'basketball', 'mma', 'boxing', 'motorsport', 'american football'];
const $ = id => document.getElementById(id);
const native = window.Capacitor?.Plugins?.HomeSportUI;
let isTv = !matchMedia('(pointer: coarse)').matches;
let matches = [], loaded = false, failed = false, fetchedAt = 0, retryAt = 0, signature = '';
let view = 'home', query = '', current = null, returnKey = '', idle;
native?.isTv?.().then(r => { isTv = r.isTv; }).catch(() => {});
native?.setTheme?.({ mode: 'dark' })?.catch?.(() => {});

const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} }
};
function el(tag, cls = '', text = '') {
  const e = document.createElement(tag);
  e.className = cls; e.textContent = text;
  return e;
}
function button(text, onClick, cls = '') {
  const b = el('button', 'f ' + cls, text);
  b.onclick = onClick;
  return b;
}
function image(src, cls = '') {
  const i = el('img', cls);
  i.alt = ''; i.loading = 'lazy'; i.onerror = () => i.remove(); i.src = src;
  return i;
}
const rank = s => (ORDER.indexOf(s) + 1) || 99;
const leagueRank = l => /^(english )?premier league$/i.test(l) ? 0 : /^(uefa )?champions league$/i.test(l) ? 1 : 2;
const compare = (a, b) => rank(a.sport) - rank(b.sport) || leagueRank(a.league) - leagueRank(b.league)
  || (b.status === 'live') - (a.status === 'live') || a.starts_at.localeCompare(b.starts_at);

function paint(badge) {
  const start = Date.parse(badge.dataset.start), left = Math.ceil((start - Date.now()) / 1000);
  const live = badge.dataset.live === '1';
  badge.classList.toggle('live', live);
  badge.textContent = live ? 'Live' : left <= 0 ? 'Starting'
    : left <= 3600 ? `Starts in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
    : new Date(start).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}
function badge(m) {
  const b = el('span', 'badge');
  b.dataset.start = m.starts_at; b.dataset.live = m.status === 'live' ? '1' : '0';
  paint(b);
  return b;
}
function teams(m) {
  const t = el('span', 'teams');
  t.append(...[m.home_logo, m.away_logo].filter(Boolean).map(u => image(u)));
  return t;
}

// The billboard previews whatever card is focused or hovered
let shown = '';
function preview(m) {
  if (shown === m.slug + m.status) return;
  shown = m.slug + m.status;
  $('hero').replaceChildren(...(m.poster ? [image(m.poster, 'art')] : []), badge(m), teams(m),
    el('h1', '', m.title), el('span', 'meta', `${m.league}. ${m.has_stream ? 'Press OK to watch' : 'Stream not added yet'}`));
}

function card(m, row) {
  const b = button('', () => open(m), 'card');
  b.dataset.key = row + '|' + m.slug;
  b.onfocus = b.onmouseenter = () => preview(m);
  if (m.poster) b.append(image(m.poster, 'art'));
  const body = el('span', 'body');
  body.append(badge(m), teams(m), el('strong', '', m.title));
  b.append(body);
  return b;
}
function row(name, list) {
  const s = el('section'), r = el('div', 'row');
  r.dataset.row = name;
  r.append(...list.map(m => card(m, name)));
  s.append(el('h2', '', name), r);
  return s;
}

const search = el('input', 'f');
search.id = 'search'; search.type = 'search'; search.placeholder = 'Search team or league';
search.dataset.key = 'search';
search.oninput = () => { query = search.value.trim().toLowerCase(); renderRows(); };

function renderRail() {
  const sports = [...new Set(matches.map(m => m.sport))].sort((a, b) => rank(a) - rank(b));
  const key = document.activeElement?.dataset.key;
  $('rail').replaceChildren(el('b', '', 'Home Sport'), ...['home', 'live', 'search', ...sports].map(v => {
    const b = button(v, () => { view = v; renderRail(); renderRows(); $('rows').scrollTop = 0; }, v === view ? 'on' : '');
    b.dataset.key = 'nav|' + v;
    return b;
  }));
  if (key?.startsWith('nav|')) focusKey(key);
}

function renderRows() {
  const active = document.activeElement, key = active?.dataset.key;
  const offsets = Object.fromEntries([...document.querySelectorAll('.row')].map(r => [r.dataset.row, r.scrollLeft]));
  const top = $('rows').scrollTop;
  const out = view === 'search' ? [search] : [];
  let list = [...matches].sort(compare);
  if (view === 'live') list = list.filter(m => m.status === 'live');
  else if (view === 'search') list = list.filter(m => `${m.title} ${m.league}`.toLowerCase().includes(query));
  else if (view !== 'home') list = list.filter(m => m.sport === view);

  if (!loaded && !failed) {
    const r = el('div', 'row');
    r.append(...Array.from({ length: 5 }, () => el('div', 'skel')));
    out.push(r);
  } else if (!list.length) {
    const s = el('div', 'state', failed && !loaded ? 'Can’t load matches. Check the connection.' : 'No matches here right now.');
    if (failed) { const b = button('Try again', () => { fetchedAt = 0; load(); }); b.dataset.key = 'retry'; s.append(b); }
    out.push(s);
  } else {
    if (view === 'home') {
      const add = (name, l) => l.length && out.push(row(name, l));
      add('Live now', list.filter(m => m.status === 'live'));
      add('Continue watching', list.filter(m => m.slug === store.get('last')));
      add('Up next', list.filter(m => m.status !== 'live')
        .sort((a, b) => a.starts_at.localeCompare(b.starts_at)).slice(0, 10));
    }
    const groups = new Map();
    for (const m of list) {
      const name = m.sport === 'football' && leagueRank(m.league) < 2 ? m.league : m.sport;
      groups.set(name, [...(groups.get(name) || []), m]);
    }
    groups.forEach((l, name) => out.push(row(name, l)));
  }
  $('rows').replaceChildren(...out);
  document.querySelectorAll('.row').forEach(r => r.scrollLeft = offsets[r.dataset.row] || 0);
  $('rows').scrollTop = top;
  if (list.length && !document.querySelector('.card:focus')) preview(list[0]);
  else if (!list.length) { shown = ''; $('hero').replaceChildren(el('h1', '', 'Home Sport')); }
  if (!current && key && !key.startsWith('nav|')) focusKey(key) || focusKey(null);
}

function focus(e, instant) {
  if (!e) return false;
  e.focus({ preventScroll: true });
  const behavior = instant ? 'auto' : 'smooth';
  const r = e.closest('[data-row]');
  if (r) r.scrollTo({ left: e.offsetLeft - r.offsetLeft - 36, behavior });
  if (e.closest('#rows')) $('rows').scrollTo({ top: (e.closest('section') || e).offsetTop - $('rows').offsetTop, behavior });
  else if (e.closest('#rail')) e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return true;
}
const focusKey = key => focus(key ? [...document.querySelectorAll('[data-key]')].find(e => e.dataset.key === key)
  : document.querySelector('#rows .f') || document.querySelector('#rail .on'), true);

async function load() {
  const now = Date.now();
  if (now - fetchedAt < 30000 || now < retryAt) return;
  fetchedAt = now;
  try {
    const res = await fetch(API);
    if (res.status === 429 || res.status === 503)
      retryAt = now + 1000 * (Number(res.headers.get('Retry-After')) || 60);
    if (!res.ok) throw new Error(res.status);
    const data = (await res.json()).matches, next = JSON.stringify(data);
    const first = !loaded;
    loaded = true; failed = false;
    if (next === signature) return;
    signature = next; matches = data;
    renderRail(); renderRows();
    if (first) focusKey(null);
    if (current) renderDock();
  } catch {
    failed = true;
    if (!loaded) { renderRows(); focusKey('retry'); }
  }
}

function play(url) {
  if (!url?.startsWith('https://offside.st/embed/')) {
    $('screen').textContent = 'The stream hasn’t been added yet. Check back closer to kickoff.';
    return;
  }
  // Official player: unsandboxed, never covered
  const f = el('iframe', 'f');
  f.allow = 'autoplay; fullscreen; picture-in-picture; encrypted-media';
  f.allowFullscreen = true; f.referrerPolicy = 'strict-origin-when-cross-origin';
  f.src = url;
  $('screen').replaceChildren(f);
  [...$('controls').children].forEach(b => b.classList.toggle('on', b.dataset.url === url));
}

function renderDock() {
  const key = document.activeElement?.dataset.key;
  const m = current, playing = $('screen').querySelector('iframe')?.src || m.embed_url;
  const fresh = matches.find(x => x.slug === m.slug) || m;
  $('title').textContent = `${m.title} — ${m.league}`;
  const add = (text, fn, id) => { const b = button(text, fn); b.dataset.key = 'dock|' + id; return b; };
  $('controls').replaceChildren(add('Back', close, 'back'), add('Fullscreen', () => clean(true), 'full'),
    add('Player controls', () => { clearTimeout(idle); $('screen').querySelector('iframe')?.focus(); }, 'into'),
    ...(fresh.sources || []).map(s => {
      const b = add(s.name, () => play(s.embed_url), 's' + s.number);
      b.dataset.url = s.embed_url; b.classList.toggle('on', s.embed_url === playing);
      return b;
    }));
  $('quick').replaceChildren(...matches.filter(x => x.status === 'live' && x.has_stream && x.slug !== m.slug)
    .sort(compare).map(x => add('● ' + x.title, () => open(x), x.slug)));
  if (key) focusKey(key);
}

// Fullscreen collapses our controls; nothing is ever drawn over the player
function clean(on) {
  clearTimeout(idle);
  $('player').classList.toggle('clean', on);
  if (on) $('peek').focus(); else { focusKey('dock|full'); arm(); }
}
function arm() {
  clearTimeout(idle);
  if (current) idle = setTimeout(() => {
    if (document.activeElement?.tagName !== 'IFRAME') clean(true);
  }, 6000);
}
$('peek').onclick = $('peek').onmouseenter = () => clean(false);

function open(m) {
  if (!current) returnKey = document.activeElement?.dataset.key;
  current = m; store.set('last', m.slug);
  $('player').hidden = false; $('player').classList.remove('clean');
  $('home').inert = $('rail').inert = true;
  $('screen').replaceChildren();
  renderDock(); play(m.embed_url);
  focusKey('dock|full'); arm();
}
function close() {
  clearTimeout(idle); current = null;
  $('screen').replaceChildren(); $('player').hidden = true;
  $('home').inert = $('rail').inert = false;
  renderRows();
  focusKey(returnKey) || focusKey(null);
}

const memory = new WeakMap();
addEventListener('keydown', e => {
  if (current) {
    if ($('player').classList.contains('clean')) { e.preventDefault(); clean(false); return; }
    arm();
  }
  const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!d) return;
  const a = document.activeElement;
  if (a === search && d[0]) return;
  e.preventDefault();
  const phoneNav = getComputedStyle($('rail')).flexDirection === 'row';
  if (!current && a.closest('#rail')) {
    const items = [...$('rail').querySelectorAll('button')], step = phoneNav ? d[0] : d[1];
    if (step) focus(items[items.indexOf(a) + step], e.repeat);
    else if (phoneNav ? d[1] < 0 : d[0] > 0) focusKey(null);
    return;
  }
  const rows = current ? [...document.querySelectorAll('#dock [data-row]')].filter(r => r.children.length)
    : [...($('rows').querySelector('#search') ? [search] : []), ...$('rows').querySelectorAll('.row, .state')];
  const i = rows.findIndex(r => r === a || r.contains(a));
  const items = r => r === search ? [search] : [...r.querySelectorAll('.f')];
  if (i < 0) return void (current ? focusKey('dock|full') : focusKey(null));
  if (d[0]) {
    const l = items(rows[i]), n = l[l.indexOf(a) + d[0]];
    if (n) focus(n, e.repeat);
    else if (!current && d[0] < 0) focus($('rail').querySelector('.on'));
    return;
  }
  memory.set(rows[i], a);
  const next = rows[i + d[1]];
  if (next) {
    const l = items(next);
    focus(l.includes(memory.get(next)) ? memory.get(next) : l[0], e.repeat);
  } else if (phoneNav && !current && d[1] > 0) focus($('rail').querySelector('.on'));
});
addEventListener('mousemove', () => { if (current && !$('player').classList.contains('clean')) arm(); });

window.Capacitor?.Plugins?.App?.addListener('backButton', () => {
  if (document.fullscreenElement) return void document.exitFullscreen();
  if (current) {
    if ($('player').classList.contains('clean')) clean(false);
    else if (isTv && document.activeElement?.tagName === 'IFRAME') { focusKey('dock|full'); arm(); }
    else close();
  } else if (!document.activeElement?.closest('#rail')) focus($('rail').querySelector('.on'));
  else window.Capacitor.Plugins.App.exitApp();
});

renderRail(); renderRows(); load();
setInterval(() => { document.querySelectorAll('.badge[data-start]').forEach(paint); }, 1000);
setInterval(() => { if (!document.hidden) load(); }, 30000);
