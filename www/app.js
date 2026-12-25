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
  $('rail').replaceChildren(el('b', '', 'Home Sport'), ...['home', 'live', 'search', 'tables', ...sports].map(v => {
    const b = button(v, () => {
      const wasTables = view === 'tables';
      view = v;
      renderRail();
      if (v === 'tables') {
        openTablesView();
      } else {
        $('home').classList.remove('tables-mode');
        renderRows();
        if (wasTables || $('rows').scrollTop) $('rows').scrollTop = 0;
      }
    }, v === view ? 'on' : '');
    b.dataset.key = 'nav|' + v;
    return b;
  }));
  if (key?.startsWith('nav|')) focusKey(key);
}

// --- Tables (API Ninjas soccerstandings) ---
const TABLES_API = 'https://api.api-ninjas.com/v1/soccerstandings?league=';
const TABLE_TTL = 3600000;
const TABLE_MIN_INTERVAL = 30000;
const TABLE_KEY_STORE = 'hs_ninjas_key';
const TABLE_LEAGUES = [
  ['epl', 'Premier League'],
  ['laliga', 'La Liga'],
  ['bundesliga', 'Bundesliga'],
  ['seriea', 'Serie A'],
  ['ucl', 'Champions League'],
  ['uel', 'Europa League']
];
const validLeague = id => TABLE_LEAGUES.some(([code]) => code === id) ? id : 'epl';
let tableLeague = validLeague(store.get('hs_table_league'));
let tablesSettingsOpen = false;
let tablesShowKey = false;
let tablesNotice = '';
let tablesNoticeKind = 'info';
const tableInFlight = new Set();
const tableLastAttempt = new Map();

const getApiKey = () => (store.get(TABLE_KEY_STORE) || '').trim();
const tblKeyInput = el('input', 'f');
tblKeyInput.id = 'tbl-key-input';
tblKeyInput.type = 'password';
tblKeyInput.placeholder = 'Paste API Ninjas key';
tblKeyInput.autocomplete = 'off';
tblKeyInput.autocapitalize = 'off';
tblKeyInput.spellcheck = false;
tblKeyInput.dataset.key = 'tbl|key';
tblKeyInput.setAttribute('aria-label', 'API Ninjas key');
tblKeyInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    e.preventDefault();
    saveTableKey();
  }
});

function getTableCache(league) {
  try {
    const raw = store.get('hs_table_' + league);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.updatedAt !== 'number' || !Array.isArray(parsed.rows)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function setTableCache(league, rows, season = '') {
  try {
    store.set('hs_table_' + league, JSON.stringify({ updatedAt: Date.now(), season, rows }));
  } catch {}
}

function formatUpdated(ts) {
  if (!ts) return '';
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return 'Updated just now';
  if (diffMin < 60) return `Updated ${diffMin}m ago`;
  const d = new Date(ts), now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return 'Updated ' + (sameDay
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }));
}

function qualColor(label) {
  const s = String(label || '');
  if (/relegat|drop|eliminat|play-?out|demot/i.test(s)) return '#ff4d6a';
  if (/champions|round of 16|direct|automatic|promot/i.test(s)) return '#4da6ff';
  if (/europa|play-?off|knockout/i.test(s)) return '#ffa940';
  if (/conference|intertoto/i.test(s)) return '#38d9a9';
  return '#ff6090';
}

function numOrDash(v, signed = false) {
  if (v === null || v === undefined || v === '') return '–';
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  return signed && n > 0 ? `+${n}` : String(n);
}

function normalizeRows(raw) {
  const list = Array.isArray(raw) ? raw
    : Array.isArray(raw?.standings) ? raw.standings
    : Array.isArray(raw?.data) ? raw.data
    : [];
  return list.map((r, i) => ({ r, i })).sort((a, b) => {
    const ar = a.r?.league_rank, br = b.r?.league_rank;
    const an = (ar === null || ar === undefined || ar === '' || !Number.isFinite(Number(ar))) ? Infinity : Number(ar);
    const bn = (br === null || br === undefined || br === '' || !Number.isFinite(Number(br))) ? Infinity : Number(br);
    return an - bn || a.i - b.i;
  }).map(({ r }) => r);
}

function teamName(r) {
  if (typeof r?.team === 'string' && r.team.trim()) return r.team.trim();
  if (r?.team?.name) return String(r.team.name);
  if (r?.team?.abbreviation) return String(r.team.abbreviation);
  if (r?.team_name) return String(r.team_name);
  return '–';
}

function saveTableKey() {
  const prev = getApiKey();
  const next = tblKeyInput.value.trim();
  tblKeyInput.value = next;
  if (!next) {
    tablesNotice = 'Enter your API Ninjas key before saving.';
    tablesNoticeKind = 'error';
    renderTables();
    focusKey('tbl|key');
    return;
  }
  store.set(TABLE_KEY_STORE, next);
  tablesSettingsOpen = false;
  tablesNotice = '';
  if (next !== prev) tableLastAttempt.delete(tableLeague);
  renderTables();
  loadTable(tableLeague, { force: true });
  focusKey('tbl|tab|' + tableLeague);
}

function clearTableKey() {
  try { localStorage.removeItem(TABLE_KEY_STORE); } catch {}
  tblKeyInput.value = '';
  tablesShowKey = false;
  tablesSettingsOpen = true;
  tablesNotice = 'Key removed. Add your API Ninjas key to load league tables.';
  tablesNoticeKind = 'info';
  renderTables();
  focusKey('tbl|key');
}

async function fetchStandingsRaw(league, key) {
  const url = TABLES_API + encodeURIComponent(league);
  try {
    const res = await fetch(url, { headers: { 'X-Api-Key': key } });
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    return { status: res.status, data };
  } catch (err) {
    // CORS or network block in WebView: retry explicitly via native CapacitorHttp
    const http = window.Capacitor?.Plugins?.CapacitorHttp;
    if (!http?.get) throw err;
    const res = await http.get({ url, headers: { 'X-Api-Key': key } });
    let data = res.data;
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch { data = null; }
    }
    return { status: res.status, data };
  }
}

async function loadTable(league, { force = false } = {}) {
  const key = getApiKey();
  const cache = getTableCache(league);
  if (!key) {
    tablesSettingsOpen = true;
    tablesNotice = 'Add your API Ninjas key to load league tables.';
    tablesNoticeKind = 'info';
    if (view === 'tables' && tableLeague === league) renderTables();
    return;
  }

  const now = Date.now();
  if (!force && cache && now - cache.updatedAt < TABLE_TTL) {
    if (view === 'tables' && tableLeague === league) {
      tablesNotice = '';
      renderTables();
    }
    return;
  }

  if (tableInFlight.has(league)) return;
  const last = tableLastAttempt.get(league) || 0;
  if (now - last < TABLE_MIN_INTERVAL) {
    if (force && view === 'tables' && tableLeague === league) {
      const wait = Math.ceil((TABLE_MIN_INTERVAL - (now - last)) / 1000);
      tablesNotice = `Already checked recently. Try again in ${wait}s.`;
      tablesNoticeKind = 'info';
      renderTables();
    }
    return;
  }

  tableLastAttempt.set(league, now);
  tableInFlight.add(league);
  if (view === 'tables' && tableLeague === league) {
    tablesNotice = cache ? 'Refreshing standings…' : '';
    tablesNoticeKind = 'info';
    renderTables();
  }

  try {
    const { status, data } = await fetchStandingsRaw(league, key);
    const errText = typeof data?.error === 'string' ? data.error : typeof data?.message === 'string' ? data.message : '';
    if (status === 401 || status === 403 || (status === 400 && /api\s*key/i.test(errText))) {
      tablesNotice = `API key rejected. Check your key in Settings.${cache ? ' Showing cached table.' : ''}`;
      tablesNoticeKind = 'error';
      if (!cache) tablesSettingsOpen = true;
    } else if (status === 429) {
      tablesNotice = `Rate limit reached.${cache ? ' Showing cached table.' : ' Please try again later.'}`;
      tablesNoticeKind = 'error';
    } else if (status < 200 || status >= 300) {
      tablesNotice = `Couldn’t load standings (HTTP ${status}).${cache ? ' Showing cached table.' : ''}`;
      tablesNoticeKind = 'error';
    } else {
      const rows = normalizeRows(data);
      const season = rows[0]?.season_label || (rows[0]?.season ? String(rows[0].season) : '');
      setTableCache(league, rows, season);
      tablesNotice = '';
    }
  } catch {
    tablesNotice = `Couldn’t reach standings API.${cache ? ' Showing cached table.' : ' Check your connection and try again.'}`;
    tablesNoticeKind = 'error';
  } finally {
    tableInFlight.delete(league);
    if (view === 'tables' && tableLeague === league) renderTables();
  }
}

function openTablesView() {
  $('home').classList.add('tables-mode');
  if (!getApiKey()) {
    tablesSettingsOpen = true;
    tablesNotice = 'Add your API Ninjas key to load league tables.';
    tablesNoticeKind = 'info';
  }
  if (!tblKeyInput.value) tblKeyInput.value = getApiKey();
  $('rows').scrollTop = 0;
  renderTables();
  loadTable(tableLeague);
}

function renderTables() {
  if (view !== 'tables') return;
  const activeKey = document.activeElement?.dataset?.key;
  const wrapScroll = $('rows').querySelector('.tbl-wrap')?.scrollLeft || 0;
  const topScroll = $('rows').scrollTop;
  const cache = getTableCache(tableLeague);
  const loading = tableInFlight.has(tableLeague);
  const out = [];

  // Compact header row (Refresh / Settings)
  const top = el('div', 'tbl-top');
  const titleText = cache?.season ? `Tables · ${cache.season}` : 'Tables';
  top.append(el('h1', '', titleText));
  const upd = el('span', 'tbl-updated', cache ? formatUpdated(cache.updatedAt) : '');
  top.append(upd);

  const actions = el('div', 'tbl-actions');
  actions.dataset.row = 'tbl-actions';
  const refBtn = button(loading ? 'Refreshing…' : 'Refresh', () => loadTable(tableLeague, { force: true }));
  refBtn.dataset.key = 'tbl|refresh';
  const setBtn = button(tablesSettingsOpen ? 'Close settings' : 'Settings', () => {
    tablesSettingsOpen = !tablesSettingsOpen;
    if (tablesSettingsOpen && !tblKeyInput.value) tblKeyInput.value = getApiKey();
    renderTables();
    focusKey(tablesSettingsOpen ? 'tbl|key' : 'tbl|settings');
  }, tablesSettingsOpen ? 'on' : '');
  setBtn.dataset.key = 'tbl|settings';
  actions.append(refBtn, setBtn);
  top.append(actions);
  out.push(top);

  // League tabs row
  const tabs = el('div', 'tbl-tabs');
  tabs.dataset.row = 'tbl-tabs';
  for (const [code, label] of TABLE_LEAGUES) {
    const b = button(label, () => {
      if (tableLeague === code && !tablesNotice) return;
      tableLeague = code;
      store.set('hs_table_league', code);
      tablesNotice = '';
      renderTables();
      loadTable(code);
      focusKey('tbl|tab|' + code);
    }, code === tableLeague ? 'on' : '');
    b.dataset.key = 'tbl|tab|' + code;
    tabs.append(b);
  }
  out.push(tabs);

  // Optional API key settings panel
  if (tablesSettingsOpen) {
    const panel = el('div', 'tbl-settings');
    panel.append(el('label', '', 'API Ninjas key (stored only on this device)'));
    tblKeyInput.type = tablesShowKey ? 'text' : 'password';
    const keyWrap = el('div');
    keyWrap.dataset.row = 'tbl-key';
    keyWrap.append(tblKeyInput);
    panel.append(keyWrap);

    const sRow = el('div', 'tbl-settings-row');
    sRow.dataset.row = 'tbl-settings-row';
    const toggleBtn = button(tablesShowKey ? 'Hide key' : 'Show key', () => {
      tablesShowKey = !tablesShowKey;
      tblKeyInput.type = tablesShowKey ? 'text' : 'password';
      toggleBtn.textContent = tablesShowKey ? 'Hide key' : 'Show key';
    });
    toggleBtn.dataset.key = 'tbl|show';
    const saveBtn = button('Save key', saveTableKey, 'on');
    saveBtn.dataset.key = 'tbl|save';
    const clearBtn = button('Clear key', clearTableKey);
    clearBtn.dataset.key = 'tbl|clear';
    const closeBtn = button('Close', () => {
      tablesSettingsOpen = false;
      renderTables();
      focusKey('tbl|settings');
    });
    closeBtn.dataset.key = 'tbl|close';
    sRow.append(toggleBtn, saveBtn, clearBtn, closeBtn);
    panel.append(sRow);
    out.push(panel);
  }

  // Notice banner (errors, rate limit, rejected key, refreshing cached data)
  if (tablesNotice) {
    out.push(el('div', 'tbl-banner' + (tablesNoticeKind === 'info' ? ' info' : ''), tablesNotice));
  }

  // Table states: loading skeleton, empty, or standings rows
  if (!cache && loading) {
    const wrap = el('div', 'tbl-wrap');
    for (let i = 0; i < 10; i++) wrap.append(el('div', 'tbl-skel'));
    out.push(wrap);
  } else if (!cache) {
    const st = el('div', 'tbl-state', getApiKey()
      ? 'No standings loaded yet.'
      : 'No API key saved yet. Enter your API Ninjas key above to view league tables.');
    if (getApiKey()) {
      const retry = button('Try again', () => loadTable(tableLeague, { force: true }));
      retry.dataset.key = 'tbl|retry';
      st.append(retry);
    }
    out.push(st);
  } else if (!cache.rows.length) {
    const st = el('div', 'tbl-state', 'No standings available for this league right now.');
    const retry = button('Refresh', () => loadTable(tableLeague, { force: true }));
    retry.dataset.key = 'tbl|retry';
    st.append(retry);
    out.push(st);
  } else {
    const wrap = el('div', 'tbl-wrap');
    const grid = el('div', 'tbl-grid');
    grid.setAttribute('role', 'table');

    const head = el('div', 'tbl-row tbl-head');
    head.setAttribute('role', 'row');
    const cols = ['#', 'Team', 'P', 'W', 'D', 'L', 'GF', 'GA', 'GD', 'Pts'];
    cols.forEach((lbl, idx) => {
      const c = el('span', 'tbl-c' + (idx === 0 ? ' tbl-rank' : idx === 1 ? ' tbl-team' : idx === 9 ? ' tbl-pts' : ''), lbl);
      c.setAttribute('role', 'columnheader');
      head.append(c);
    });
    grid.append(head);

    const legendSeen = [];
    const legendSet = new Set();
    for (const r of cache.rows) {
      const q = typeof r?.qualification === 'string' ? r.qualification.trim() : '';
      const color = q ? qualColor(q) : '';
      if (q && !legendSet.has(q)) {
        legendSet.add(q);
        legendSeen.push([q, color]);
      }

      const rowEl = el('div', 'tbl-row tbl-item f');
      rowEl.setAttribute('role', 'row');
      rowEl.tabIndex = 0;
      rowEl.dataset.key = `tbl|r|${tableLeague}|${r?.team?.team_id || teamName(r)}|${r?.league_rank ?? ''}`;
      if (color) rowEl.style.setProperty('--q', color);
      if (q) rowEl.title = q;

      const nameEl = el('span', 'tbl-c tbl-team', teamName(r));
      nameEl.setAttribute('role', 'cell');
      const deducted = Number(r?.points_deducted);
      if (Number.isFinite(deducted) && deducted > 0) {
        nameEl.append(el('span', 'tbl-ded', `(-${deducted})`));
      }

      const vals = [
        [numOrDash(r?.league_rank), 'tbl-c tbl-rank'],
        null,
        [numOrDash(r?.games_played), 'tbl-c'],
        [numOrDash(r?.wins), 'tbl-c'],
        [numOrDash(r?.draws), 'tbl-c'],
        [numOrDash(r?.losses), 'tbl-c'],
        [numOrDash(r?.goals_for), 'tbl-c'],
        [numOrDash(r?.goals_against), 'tbl-c'],
        [numOrDash(r?.goal_difference, true), 'tbl-c'],
        [numOrDash(r?.points), 'tbl-c tbl-pts']
      ];
      vals.forEach((v, idx) => {
        if (idx === 1) { rowEl.append(nameEl); return; }
        const cell = el('span', v[1], v[0]);
        cell.setAttribute('role', 'cell');
        rowEl.append(cell);
      });
      grid.append(rowEl);
    }
    wrap.append(grid);
    out.push(wrap);

    if (legendSeen.length) {
      const leg = el('div', 'tbl-legend');
      for (const [label, color] of legendSeen) {
        const item = el('span');
        const dot = el('i', 'tbl-dot');
        dot.style.background = color;
        item.append(dot, label);
        leg.append(item);
      }
      out.push(leg);
    }
  }

  $('rows').replaceChildren(...out);
  const wrapEl = $('rows').querySelector('.tbl-wrap');
  if (wrapEl) wrapEl.scrollLeft = wrapScroll;
  $('rows').scrollTop = topScroll;
  if (!current && activeKey && !activeKey.startsWith('nav|')) focusKey(activeKey);
}

function renderRows() {
  if (view === 'tables') return;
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
  if (e.classList?.contains('tbl-item')) e.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior });
  else if (e.closest('.tbl-top, .tbl-tabs')) $('rows').scrollTo({ top: 0, behavior });
  else if (e.closest('.tbl-settings')) e.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior });
  else if (e.closest('#rows')) $('rows').scrollTo({ top: (e.closest('section') || e).offsetTop - $('rows').offsetTop, behavior });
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
  if ((a === search || a === tblKeyInput) && d[0]) return;
  e.preventDefault();
  const phoneNav = getComputedStyle($('rail')).flexDirection === 'row';
  if (!current && a.closest('#rail')) {
    const items = [...$('rail').querySelectorAll('button')], step = phoneNav ? d[0] : d[1];
    if (step) focus(items[items.indexOf(a) + step], e.repeat);
    else if (phoneNav ? d[1] < 0 : d[0] > 0) {
      if (view === 'tables') focusKey('tbl|tab|' + tableLeague) || focusKey(null);
      else focusKey(null);
    }
    return;
  }
  if (!current && view === 'tables') {
    const rows = [
      ...$('rows').querySelectorAll('[data-row], .tbl-item, .tbl-state')
    ].filter(r => r.classList.contains('tbl-item') || r.querySelector('.f'));
    const i = rows.findIndex(r => r === a || r.contains(a));
    const items = r => r.classList.contains('tbl-item') ? [r] : [...r.querySelectorAll('.f')];
    if (i < 0) return void (focusKey('tbl|tab|' + tableLeague) || focusKey(null));
    if (d[0]) {
      const r = rows[i];
      if (r.classList.contains('tbl-item')) {
        const wrap = $('rows').querySelector('.tbl-wrap');
        if (wrap && wrap.scrollWidth > wrap.clientWidth + 1) {
          if (d[0] < 0 && wrap.scrollLeft <= 2) {
            focus($('rail').querySelector('.on'));
          } else {
            wrap.scrollBy({ left: d[0] * 120, behavior: e.repeat ? 'auto' : 'smooth' });
          }
        } else if (d[0] < 0) {
          focus($('rail').querySelector('.on'));
        }
        return;
      }
      const l = items(r), n = l[l.indexOf(a) + d[0]];
      if (n) focus(n, e.repeat);
      else if (d[0] < 0) focus($('rail').querySelector('.on'));
      return;
    }
    memory.set(rows[i], a);
    const next = rows[i + d[1]];
    if (next) {
      const l = items(next);
      // Up from the first table row returns to the active league tab when tabs are next
      const tabActive = next.dataset?.row === 'tbl-tabs' ? next.querySelector('.on') : null;
      const target = tabActive || (l.includes(memory.get(next)) ? memory.get(next) : l[0]);
      focus(target, e.repeat);
    } else if (phoneNav && d[1] > 0) focus($('rail').querySelector('.on'));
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
  } else if (view === 'tables' && tablesSettingsOpen) {
    tablesSettingsOpen = false;
    renderTables();
    focusKey('tbl|settings');
  } else if (!document.activeElement?.closest('#rail')) focus($('rail').querySelector('.on'));
  else window.Capacitor.Plugins.App.exitApp();
});

renderRail(); renderRows(); load();
setInterval(() => { document.querySelectorAll('.badge[data-start]').forEach(paint); }, 1000);
setInterval(() => { if (!document.hidden) load(); }, 30000);
