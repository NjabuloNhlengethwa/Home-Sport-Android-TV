const API = 'https://offside.st/api/v1/public/matches';
const $ = id => document.getElementById(id);
let matches = [], fetchedAt = 0, retryAt = 0, sport = 'all', current = null, last = null;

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

function render() {
  const key = document.activeElement?.dataset.key;
  const sports = ['all', ...new Set(matches.map(m => m.sport))];
  $('filters').replaceChildren(...sports.map(s => {
    const b = button(s, () => { sport = s; render(); });
    b.dataset.key = 's:' + s; b.className = s === sport ? 'on' : '';
    return b;
  }));
  const list = matches.filter(m => sport === 'all' || m.sport === sport);
  $('msg').textContent = list.length ? '' : 'No matches right now.';
  $('grid').replaceChildren(...list.map(m => {
    const b = button(m.title, () => open(m));
    b.dataset.key = m.slug; b.className = m.status === 'live' ? 'live' : '';
    const info = document.createElement('small');
    const time = new Date(m.starts_at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
    info.textContent = `${m.league}, ${m.status === 'live' ? 'live now' : time}`;
    b.append(info);
    return b;
  }));
  if (!current) ([...document.querySelectorAll('button')].find(b => b.dataset.key === key)
    || $('grid').firstChild || $('filters').firstChild)?.focus();
}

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

function open(m) {
  current = m; last = document.activeElement;
  $('home').hidden = true; $('player').hidden = false;
  $('bar').replaceChildren(button('Back', close),
    ...(m.sources || []).map(s => button(s.name, () => play(s.embed_url))));
  $('bar').firstChild.focus();
  play(m.embed_url);
}

function close() {
  current = null; $('screen').replaceChildren();
  $('player').hidden = true; $('home').hidden = false;
  render(); load();
}

// Arrow keys move to the nearest button in that direction
addEventListener('keydown', e => {
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!dir) return;
  e.preventDefault();
  const centre = el => { const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
  const [x, y] = centre(document.activeElement);
  let best, score = Infinity;
  for (const b of document.querySelectorAll('button')) {
    if (b === document.activeElement || !b.offsetParent) continue;
    const [bx, by] = centre(b);
    const ahead = (bx - x) * dir[0] + (by - y) * dir[1];
    const side = Math.abs((bx - x) * dir[1]) + Math.abs((by - y) * dir[0]);
    if (ahead > 5 && ahead + side * 3 < score) { best = b; score = ahead + side * 3; }
  }
  best?.focus();
});

window.Capacitor?.Plugins?.App?.addListener('backButton', () =>
  {
  if (!current) window.Capacitor.Plugins.App.exitApp();
  else if (document.activeElement.tagName === 'IFRAME') $('bar').firstChild.focus();
  else close();
});

load();
setInterval(() => { if (!current && !document.hidden) load(); }, 30000);
