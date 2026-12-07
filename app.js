import { readBoard, signScore, memoText } from './lib/board.js';
import { features, predict, reasons, bucketOf, bucketLabel, fmtFeature, fmtUsd, FEATURES, HOUR, DAY } from './lib/dayone.js';

/* ================================================================ setup */

const $ = (s, el = document) => el.querySelector(s);
const START = Date.UTC(2026, 11, 1); // puzzle #1
const SITE = location.origin + location.pathname.replace(/index\.html$/, '');
const GT = 'https://api.geckoterminal.com/api/v2'; // CoinGecko's keyless onchain API
const JUP = 'https://lite-api.jup.ag';
const RPC = 'https://solana-rpc.publicnode.com';
const PER_DAY = 5;

const store = {
  read() { try { return JSON.parse(localStorage.getItem('dayone.v1')) || {}; } catch { return {}; } },
  write(v) { try { localStorage.setItem('dayone.v1', JSON.stringify(v)); } catch { /* private mode */ } },
};

let DATA = null, MODEL = null, STATS = null;
let game = null; // { day, practice, picks: [token], i, answers: [bool right], guesses: [bool lived] }

const dayIndex = (t = Date.now()) => Math.floor((t - START) / DAY / 1000) + 1;

async function loadData() {
  const get = (f) => fetch(`data/${f}`, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(f); return r.json(); });
  [DATA, MODEL, STATS] = await Promise.all([get('cohort.json'), get('model.json'), get('stats.json')]);
}

/* ============================================================== puzzles */

function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function shuffle(arr, r) { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

// Some launches are named to shock. Day One never puts those in front of players.
const OFFENSIVE = /p=?n[i1]s|pen[i1]s|d[i1]ck|cock|pussy|tits|boob|anal\b|fuck|shit|abort|nazi|hitler|rape|rapist|nigg|n1gg|fag|retard|kkk|holocaust|isis|terroris|porn|pedo|incest|cum\b|sex|suicide|kill|shoot|slave|whore|cunt|jew/i;
const presentable = (t) => !OFFENSIVE.test(`${t.symbol} ${t.name}`);

function pickFive(seed, practice = false) {
  const r = rng(seed * 2654435761);
  // The dataset grows every day. A daily puzzle only draws from tokens that were already in it
  // before that day began, so everyone gets the same five all day, whenever the data rebuilds.
  const cutoff = practice ? Infinity : START + (seed - 1) * DAY * 1000 - 36 * DAY * 1000;
  const pool = DATA.tokens.filter((t) => presentable(t) && t.image && t.c?.length === 24 && t.f.vol24 >= 5000 && Date.parse(t.createdAt) <= cutoff);
  const alive = shuffle(pool.filter((t) => t.alive), r);
  const dead = shuffle(pool.filter((t) => !t.alive), r);
  // Real survival is rare, so daily sets are mixed on purpose: 1 to 3 survivors.
  const k = Math.min(alive.length, 1 + Math.floor(r() * 3));
  return shuffle([...alive.slice(0, k), ...dead.slice(0, PER_DAY - k)], r);
}

/* ================================================================ intro */

const els = {
  intro: $('#intro'), start: $('#start'), meta: $('#puzzle-meta'), introNote: $('#intro-note'),
  board: $('#board'), slots: $('#slots'), card: $('#card'), stamp: $('#stamp'),
  img: $('#c-img'), sym: $('#c-sym'), sub: $('#c-sub'), count: $('#c-count'), svg: $('#c-svg'), cap: $('#c-chart-cap'), facts: $('#c-facts'),
  answer: $('#answer'), lived: $('#say-lived'), died: $('#say-died'),
  reveal: $('#reveal'), rVerdict: $('#r-verdict'), rThirty: $('#r-thirty'), rToday: $('#r-today'), rModel: $('#r-model'), rWhy: $('#r-why'), next: $('#next'), rLink: $('#r-link'),
  done: $('#done'), dScore: $('#d-score'), dLine: $('#d-line'), share: $('#share'), tweet: $('#tweet'), practice: $('#practice'), dNext: $('#d-next'), dStreak: $('#d-streak'),
};

function renderMethod() {
  const m = MODEL.metrics, q = m.quintiles, pc = (x) => (x === 0 ? '0' : x < 0.095 ? (x * 100).toFixed(1) : Math.round(x * 100)) + '%';
  $('#metrics').innerHTML = `<div><dt>Ranks a survivor above a dead token (AUC)</dt><dd>${pc(m.testAuc)}</dd></div>
    <div><dt>Alive among the 10% it likes most</dt><dd>${pc(m.topDecileAlive)}</dd></div>
    <div><dt>Alive overall</dt><dd>${pc(m.baseRate)}</dd></div>`;
  if (!q) { $('.quint-fig').hidden = true; $('#q-lede').textContent = `Tested on the newest ${m.test.toLocaleString('en-US')} tokens, which it never saw during training.`; return; }
  $('#q-lede').textContent = `Tested on the newest ${m.test.toLocaleString('en-US')} graduations, which it never saw during training. Of the fifth it liked least, ${q[0].alive ? pc(q[0].alive) : 'none'} survived. Of the fifth it liked most, ${pc(q[4].alive)}.`;
  const top = Math.max(...q.map((g) => Math.max(g.alive, g.predicted)), 0.01) * 1.15;
  const fig = $('#quint');
  fig.replaceChildren(...q.map((g) => {
    const c = document.createElement('div'); c.className = 'q-col';
    const hi = (100 * Math.max(g.alive, g.predicted)) / top;
    c.innerHTML = `<span class="q-val" style="bottom:calc(${hi}% + 6px)">${pc(g.alive)}</span><span class="q-bar" style="height:${(100 * g.alive) / top}%"></span><span class="q-pred" style="bottom:${(100 * g.predicted) / top}%"></span>`;
    c.title = `${Math.round(g.alive * g.n)} of ${g.n} alive; the model predicted ${pc(g.predicted)}`;
    return c;
  }));
  fig.setAttribute('aria-label', 'Share alive at day 30 by model score group, least liked to most liked: ' + q.map((g) => pc(g.alive)).join(', '));
  let labels = $('.q-labels');
  if (!labels) { labels = document.createElement('div'); labels.className = 'q-labels'; fig.after(labels); }
  labels.innerHTML = '<span>Liked least</span><span></span><span></span><span></span><span>Liked most</span>';
}

function renderIntro() {
  const d = dayIndex();
  const date = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  els.meta.textContent = `Puzzle ${d}, ${date}`;
  const saved = store.read().days?.[d];
  els.start.disabled = false;
  els.start.textContent = saved?.answers?.length === PER_DAY ? 'See today’s result' : 'Play today’s five';
  renderDeck(pickFive(d));
  const n = STATS.n, alive = STATS.alive;
  els.introNote.textContent = `Drawn from ${n.toLocaleString('en-US')} real graduations, of which only ${Math.round((100 * alive) / n)}% were still alive at day 30. Every daily five has at least one survivor.`;
}

// A small day-one price line, as a multiple of the opening price.
function spark(t, w, h, pad = 3) {
  const open = t.o || t.c.find((k) => k[0])?.[0];
  const rel = t.c.map((k) => (k[0] && open ? k[0] / open : null));
  const vals = [1, ...rel.filter(Boolean)];
  const lo = Math.log(Math.min(...vals)), hi = Math.log(Math.max(...vals)), span = hi - lo || 1;
  const x = (i) => pad + (i / 23) * (w - 2 * pad), y = (v) => pad + (h - 2 * pad) * (1 - (Math.log(v) - lo) / span);
  let d = ''; rel.forEach((v, i) => { if (v !== null) d += (d ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1); });
  return `<svg viewBox="0 0 ${w} ${h}" aria-hidden="true"><line class="open-line" x1="${pad}" x2="${w - pad}" y1="${y(1).toFixed(1)}" y2="${y(1).toFixed(1)}"/><path class="price-line" style="stroke-width:2" d="${d}"/></svg>`;
}

function renderDeck(picks) {
  const deck = $('#deck');
  const spots = [['-118px', '18px', '-9deg'], ['118px', '18px', '9deg'], ['-60px', '6px', '-4.5deg'], ['60px', '6px', '4.5deg'], ['0px', '-6px', '0deg']];
  const narrow = matchMedia('(max-width: 959px)').matches;
  deck.replaceChildren(...picks.slice().reverse().map((t, k) => {
    const m = document.createElement('div'); m.className = 'mini';
    const [x, y, r] = spots[k];
    m.style.setProperty('--x', narrow ? `${parseFloat(x) * 0.62}px` : x); m.style.setProperty('--y', y); m.style.setProperty('--r', r);
    const grad = new Date(t.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    m.innerHTML = `<div class="mini-head"><img class="mini-img" alt=""><div style="min-width:0"><p class="mini-sym"></p><p class="mini-sub">Graduated ${grad}</p></div></div>${spark(t, 238, 108)}<div class="mini-q"><span>Alive at day 30?</span><span class="mini-slot">?</span></div>`;
    $('.mini-img', m).src = t.image; $('.mini-sym', m).textContent = '$' + t.symbol;
    return m;
  }));
  requestAnimationFrame(() => requestAnimationFrame(() => deck.classList.add('fanned')));
}

els.start.addEventListener('click', () => startGame(dayIndex(), false));
els.practice.addEventListener('click', () => startGame(Math.floor(Math.random() * 1e9), true));

function startGame(seed, practice) {
  const picks = pickFive(seed, practice);
  const saved = practice ? null : store.read().days?.[seed];
  game = { day: seed, practice, picks, i: 0, answers: [], guesses: [] };
  if (saved?.answers?.length === PER_DAY) { game.answers = saved.answers; game.guesses = saved.guesses; showDone(); return; }
  if (saved?.answers?.length) { game.answers = saved.answers; game.guesses = saved.guesses; game.i = saved.answers.length; }
  els.intro.hidden = true; els.done.hidden = true; els.board.hidden = false;
  showCard();
  els.board.scrollIntoView({ block: 'start' });
}

/* ================================================================= card */

function renderSlots() {
  els.slots.replaceChildren(...Array.from({ length: PER_DAY }, (_, i) => {
    const li = document.createElement('li');
    if (i < game.answers.length) li.className = game.answers[i] ? 'right' : 'wrong';
    else if (i === game.i) li.className = 'now';
    li.setAttribute('aria-label', i < game.answers.length ? `Token ${i + 1}: ${game.answers[i] ? 'right' : 'wrong'}` : `Token ${i + 1}`);
    return li;
  }));
}

function showCard() {
  const t = game.picks[game.i];
  renderSlots();
  els.stamp.className = 'stamp'; els.stamp.textContent = '';
  els.answer.hidden = false; els.reveal.hidden = true;
  els.lived.disabled = els.died.disabled = false;

  els.img.style.visibility = '';
  if (t.image) { els.img.src = t.image; els.img.hidden = false; } else els.img.hidden = true;
  els.sym.textContent = '$' + t.symbol;
  const grad = new Date(t.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  els.sub.textContent = `${t.name}. Graduated from pump.fun ${grad}.`;
  els.count.textContent = `${game.i + 1} of ${PER_DAY}`;
  drawChart(t);

  const f = t.f;
  const socials = f.socials === null ? 'Unknown' : f.socials === 0 ? 'None' : `${f.socials} of 3`;
  const auth = t.auth ? (t.auth[0] || t.auth[1] ? [t.auth[0] && 'can mint', t.auth[1] && 'can freeze'].filter(Boolean).join(', ') : 'Revoked') : 'Unknown';
  const facts = [
    ['Volume on day one', fmtUsd(f.vol24)],
    ['Market cap after 24 hours', fmtUsd(f.mcap)],
    ['Highest price, vs. opening', fmtFeature('peak', f.peak)],
    ['Price after 24 hours, vs. its peak', fmtFeature('fromPeak', f.fromPeak)],
    ['Volume in the first 2 hours', fmtFeature('early', f.early)],
    ['Social links', socials],
    ['Creator controls', auth],
    ['Hours with no trades', String(f.quiet)],
  ];
  els.facts.replaceChildren(...facts.map(([k, v]) => {
    const d = document.createElement('div');
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    d.append(dt, dd); return d;
  }));
  els.lived.focus({ preventScroll: true });
}

function drawChart(t) {
  // Drawn at the size it is shown, so labels stay 12px on any screen.
  const W = Math.round(els.svg.parentElement.getBoundingClientRect().width) || 600;
  const H = Math.round(Math.min(260, Math.max(190, W * 0.42)));
  const left = 6, right = 46, top = 12, volH = Math.round(H * 0.17), volTop = H - 20 - volH, priceH = volTop - 16 - top;
  els.svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const closes = t.c.map((k) => k[0] || null);
  const vols = t.c.map((k) => k[1] || 0);
  const open = t.o || closes.find(Boolean);
  const rel = closes.map((c) => (c && open ? c / open : null));
  const vals = [1, ...rel.filter(Boolean)];
  const lo = Math.log(Math.min(...vals)), hi = Math.log(Math.max(...vals));
  const span = hi - lo || 1;
  const x = (i) => left + (i / 23) * (W - left - right);
  const y = (v) => top + priceH - ((Math.log(v) - lo) / span) * priceH;
  let d = '', area = '';
  rel.forEach((v, i) => { if (v === null) return; d += (d ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1); });
  const firstI = rel.findIndex((v) => v !== null);
  area = d + `L${x(23).toFixed(1)} ${top + priceH}L${x(firstI).toFixed(1)} ${top + priceH}Z`;
  const vmax = Math.max(...vols, 1);
  const bw = Math.max(2, (W - left - right) / 24 - 3);
  const bars = vols.map((v, i) => `<rect class="vol-bar" x="${(x(i) - bw / 2).toFixed(1)}" y="${(volTop + volH - (v / vmax) * volH).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, (v / vmax) * volH).toFixed(1)}" rx="2"/>`).join('');
    const label = (v) => (v >= 10 ? Math.round(v) : v >= 1 ? v.toFixed(1) : v.toFixed(2)) + '×';
  els.svg.innerHTML = `
    <line class="open-line" x1="${left}" x2="${W - right}" y1="${y(1)}" y2="${y(1)}"/>
    <path class="price-area" d="${area}"/>
    <path class="price-line" d="${d}"/>
    <text class="axis-text" x="${W - right + 6}" y="${y(1) + 4}">1×</text>
    ${rel[23] && Math.abs(y(rel[23]) - y(1)) > 14 ? `<text class="axis-text end-text" x="${W - right + 6}" y="${y(rel[23]) + 5}">${label(rel[23])}</text>` : ''}
    ${bars}
    <text class="axis-text" x="${left}" y="${H}">Hour 1</text>
    <text class="axis-text" x="${W - right}" y="${H}" text-anchor="end">Hour 24</text>`;
  const last = rel[23];
  els.cap.textContent = `Price against its opening price (dashed line) and volume, hour by hour. It ended day one at ${last ? label(last) : 'an unknown price'}.`;
}
let resizeTimer;
addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (game && !els.board.hidden) drawChart(game.picks[game.i]); }, 150); });

/* =============================================================== answer */

els.lived.addEventListener('click', () => answer(true));
els.died.addEventListener('click', () => answer(false));
document.addEventListener('keydown', (e) => {
  if (els.board.hidden || e.metaKey || e.ctrlKey || e.altKey || e.target.matches('input, textarea')) return;
  if (!els.answer.hidden && (e.key === 'l' || e.key === 'L')) answer(true);
  else if (!els.answer.hidden && (e.key === 'd' || e.key === 'D')) answer(false);
  else if (!els.reveal.hidden && (e.key === 'Enter' || e.key === 'ArrowRight') && document.activeElement !== els.rLink) { e.preventDefault(); els.next.click(); }
});

function answer(saidLived) {
  if (els.answer.hidden) return;
  const t = game.picks[game.i];
  const right = saidLived === t.alive;
  game.answers.push(right); game.guesses.push(saidLived);
  if (!game.practice) {
    const s = store.read(); s.days = s.days || {};
    s.days[game.day] = { answers: game.answers, guesses: game.guesses };
    store.write(s);
  }
  els.lived.disabled = els.died.disabled = true;
  els.stamp.textContent = t.alive ? 'LIVED' : 'DIED';
  els.stamp.className = 'stamp ' + (t.alive ? 'lived' : 'died');
  requestAnimationFrame(() => els.stamp.classList.add('on'));
  renderSlots();
  showReveal(t, right);
}

function showReveal(t, right) {
  els.answer.hidden = true; els.reveal.hidden = false;
  els.rVerdict.className = 'verdict ' + (right ? 'right' : 'wrong');
  els.rVerdict.textContent = `${right ? 'Right.' : 'Not this time.'} ${t.alive ? 'It was still alive at day 30.' : 'It was dead by day 30.'}`;

  const m = t.mult;
  const multTxt = m === null || m === undefined ? 'an unknown price' : m >= 10 ? `${Math.round(m)}×` : m >= 1 ? `${m.toFixed(1)}×` : m >= 0.01 ? `${m.toFixed(2)}×` : 'less than 0.01×';
  els.rThirty.textContent = t.why === 'no trades near day 30' || !(t.vol30 >= 1)
    ? 'Around day 30 nobody was trading it at all.'
    : `Around day 30 it traded at ${multTxt} its first-day close, with ${fmtUsd(t.vol30 || 0)} of volume a day.`;
  els.rToday.textContent = 'Checking where it is today…';
  today(t).then((s) => { if (game.picks[game.i] === t) els.rToday.textContent = s; });

  const p = predict(t.f, MODEL);
  els.rModel.textContent = `Our model, trained on ${MODEL.metrics.n.toLocaleString('en-US')} graduations, gave it a ${pct(p)} chance.`;
  els.rWhy.replaceChildren(...reasons(t.f, MODEL, 3).map((r) => {
    const li = document.createElement('li'); li.textContent = baseRateSentence(r.key, t.f[r.key]); return li;
  }));
  els.rLink.href = `https://www.geckoterminal.com/solana/pools/${t.pool}`;
  els.rLink.textContent = 'See its chart on CoinGecko';
  els.next.textContent = game.i === PER_DAY - 1 ? 'See my score' : 'Next token';
  els.next.focus({ preventScroll: true });
}

els.next.addEventListener('click', () => {
  if (game.i === PER_DAY - 1) { showDone(); return; }
  game.i++; showCard();
  els.card.scrollIntoView({ block: 'nearest' });
});

const pct = (p) => (p < 0.01 ? 'under 1%' : p > 0.99 ? 'over 99%' : Math.round(p * 100) + '%');

function baseRateSentence(key, value) {
  const fs = STATS.features[key];
  const b = bucketOf(key, value);
  if (!fs || b === null) return '';
  const bucket = fs.buckets[b];
  const rate = bucket.n ? bucket.alive / bucket.n : 0;
  const overall = STATS.alive / STATS.n;
  const label = FEATURES.find((x) => x[0] === key)[1];
  const cmp = rate > overall * 1.25 ? 'better than' : rate < overall * 0.8 ? 'worse than' : 'about the same as';
  if (key === 'socials') {
    const n = ['no social links', 'one social link', 'two social links', 'all three social links'][b];
    return `It had ${n} (X, Telegram, website). Graduations with ${n} lived ${Math.round(rate * 100)}% of the time, ${cmp} the ${Math.round(overall * 100)}% average (${bucket.n.toLocaleString('en-US')} tokens).`;
  }
  return `${label}: ${fmtFeature(key, value)}. Graduations in the same range (${bucketLabel(key, b)}) lived ${Math.round(rate * 100)}% of the time, ${cmp} the ${Math.round(overall * 100)}% average (${bucket.n.toLocaleString('en-US')} tokens).`;
}

async function today(t) {
  try {
    const j = await fetch(`${GT}/networks/solana/tokens/${t.mint}`).then((r) => r.json());
    const a = j?.data?.attributes;
    if (!a) return 'CoinGecko has no live data for it today.';
    const liq = Number(a.total_reserve_in_usd) || 0;
    const price = Number(a.price_usd) || 0;
    const close24 = t.c[23][0];
    const mult = close24 && price ? price / close24 : null;
    if (liq < 500) return `Today there is ${fmtUsd(liq)} of liquidity left. It is effectively gone.`;
    return `Today it trades at ${mult === null ? 'an unknown multiple of' : (mult >= 1 ? mult.toFixed(1) : mult.toFixed(2)) + '×'} its first-day close, with ${fmtUsd(liq)} of liquidity (live from CoinGecko).`;
  } catch { return 'Couldn’t reach CoinGecko for today’s price.'; }
}

/* ================================================================= done */

function showDone() {
  els.board.hidden = true; els.intro.hidden = true; els.done.hidden = false;
  const score = game.answers.filter(Boolean).length;
  const modelScore = game.picks.filter((t) => (predict(t.f, MODEL) >= MODEL.threshold) === t.alive).length;
  els.dScore.textContent = `${score}/${PER_DAY}`;
  const label = game.practice ? 'Practice round' : `Puzzle ${game.day}`;
  els.dLine.textContent = `${label}. The model scored ${modelScore}/${PER_DAY} on the same tokens. ${score > modelScore ? 'You beat it.' : score === modelScore ? 'You tied it.' : 'It beat you this time.'}`;
  const grid = game.answers.map((r) => (r ? '🟩' : '🟥')).join('');
  $('#d-vs').innerHTML = `<span>You<b>${score}/${PER_DAY}</b></span><span>Model<b>${modelScore}/${PER_DAY}</b></span>`;
  $('#d-recap').replaceChildren(...game.picks.map((t, i) => {
    const li = document.createElement('li'); li.className = game.answers[i] ? 'right' : 'wrong';
    li.innerHTML = `<img alt=""><div style="min-width:0"><p class="recap-sym"></p><p class="recap-you"></p></div>${spark(t, 96, 34, 2)}<span class="chip ${t.alive ? 'lived' : 'died'}">${t.alive ? 'LIVED' : 'DIED'}</span>`;
    $('img', li).src = t.image; $('.recap-sym', li).textContent = '$' + t.symbol;
    $('.recap-you', li).textContent = `You said ${game.guesses[i] ? 'lived' : 'died'}: ${game.answers[i] ? 'right' : 'wrong'}`;
    return li;
  }));
  const text = `Day One ${game.practice ? '(practice)' : '#' + game.day} ${score}/${PER_DAY}\n${grid}\nCan you tell which Solana launches survive?`;
  els.share.onclick = async () => {
    try { await navigator.clipboard.writeText(`${text}\n${SITE}`); els.share.textContent = 'Copied'; }
    catch { els.share.textContent = 'Select and copy the grid'; }
    setTimeout(() => { els.share.textContent = 'Copy result'; }, 2000);
  };
  els.tweet.href = `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(SITE)}`;

  if (!game.practice) {
    const s = store.read();
    const days = Object.keys(s.days || {}).map(Number).filter((d) => s.days[d].answers?.length === PER_DAY).sort((a, b) => a - b);
    let streak = 0; for (let d = dayIndex(); days.includes(d); d--) streak++;
    const avg = days.length ? days.reduce((sum, d) => sum + s.days[d].answers.filter(Boolean).length, 0) / days.length : 0;
    els.dStreak.innerHTML = '';
    for (const [k, v] of [['Days played', days.length], ['Streak', streak], ['Average score', avg.toFixed(1)]]) {
      const d = document.createElement('div'); d.innerHTML = '<dt></dt><dd></dd>';
      d.firstChild.textContent = k; d.lastChild.textContent = v; els.dStreak.append(d);
    }
    const msLeft = (START + dayIndex() * DAY * 1000) - Date.now();
    els.dNext.textContent = `New puzzle in ${Math.floor(msLeft / 3.6e6)} h ${Math.floor((msLeft % 3.6e6) / 6e4)} min.`;
  } else { els.dStreak.innerHTML = ''; els.dNext.textContent = ''; }
  $('#chain').hidden = game.practice;
  if (!game.practice) showBoard(game.day, score, grid);
  els.done.scrollIntoView({ block: 'start' });
}

/* ==================================================== new graduates */

async function showFresh() {
  const j = await loadRecent();
  const now = Date.now();
  const all = (j?.tokens || []).filter((t) => now - Date.parse(t.createdAt) < 48 * HOUR * 1000 && presentable(t))
    .map((t) => ({ ...t, p: predict(t.f, MODEL), mult: t.now?.price && t.c[23] ? t.now.price / t.c[23] : null }));
  // A token already 90% below its day-one close has failed by Day One's own definition; don't rank it.
  const gone = all.filter((t) => t.mult !== null && t.mult < 0.1);
  const list = all.filter((t) => !gone.includes(t)).sort((a, b) => b.p - a.p);
  if (list.length < 5) return;
  const base = STATS.alive / STATS.n, pct = (p) => Math.round(p * 100);
  const below = list.filter((t) => t.p < base).length, best = list[0];
  $('#fresh-sum').textContent = `${all.length} tokens finished their first day since this time yesterday. ${gone.length} of them have already lost 90% of their day-one price. Of the rest, ${below} had a day one like tokens that survived less often than the ${pct(base)}% average. The best-looking, $${best.symbol}, gets ${pct(best.p)}%.`;
  const row = (t) => {
    const li = document.createElement('li'), a = document.createElement('a');
    a.href = `https://www.geckoterminal.com/solana/pools/${t.pool}`; a.target = '_blank'; a.rel = 'noopener';
    const hrs = Math.round((now - Date.parse(t.createdAt)) / HOUR / 1000);
    const mult = t.mult;
    const nowTxt = mult ? `, now ${mult >= 10 ? Math.round(mult) : mult >= 1 ? mult.toFixed(1) : mult.toFixed(2)}×<span class="f-long"> its day-one close</span>` : '';
    a.innerHTML = `<img alt=""><div style="min-width:0"><p class="f-sym"></p><p class="f-sub"><span class="f-long">Graduated </span>${hrs} h ago${nowTxt}</p></div>${spark({ ...t, c: t.c.map((x) => [x]) }, 96, 34, 2)}<span class="f-odds"><b class="${t.p >= 2 * base ? 'hi' : ''}">${pct(t.p)}%</b><small>alive at day 30</small></span>`;
    if (t.image) $('img', a).src = t.image; else $('img', a).style.visibility = 'hidden';
    $('.f-sym', a).textContent = '$' + t.symbol;
    a.setAttribute('aria-label', `$${t.symbol}: ${pct(t.p)}% of similar tokens were alive at day 30. Opens its chart on GeckoTerminal.`);
    li.append(a); return li;
  };
  const SHOW = 8, more = $('#fresh-more');
  const draw = (all) => $('#fresh-list').replaceChildren(...(all ? list : list.slice(0, SHOW)).map(row));
  draw(false);
  more.hidden = list.length <= SHOW; more.textContent = `Show all ${list.length}`;
  more.onclick = () => { draw(true); more.hidden = true; };
  const at = new Date(j.meta.builtAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  $('#fresh-note').innerHTML = `Odds from history, not advice. <a class="attrib" href="https://www.coingecko.com/en/api" target="_blank" rel="noopener">Data provided by CoinGecko</a>, updated every hour (last at ${at} UTC).`;
  $('#fresh').hidden = false;
}

/* ======================================================== solana board */

async function showBoard(day, score, grid) {
  const list = $('#b-list'), sum = $('#b-summary'), btn = $('#b-sign'), note = $('#b-note');
  const mine = store.read().signed?.[day];
  btn.hidden = !!mine;
  if (mine) note.innerHTML = `You signed this score. <a href="https://solscan.io/tx/${mine}" target="_blank" rel="noopener">See it on Solscan</a>.`;
  const draw = async () => {
    try {
      const rows = await readBoard(day);
      if (!rows.length) { sum.textContent = `No scores signed for puzzle ${day} yet. Be the first: it takes one memo transaction.`; list.replaceChildren(); return; }
      const avg = rows.reduce((a, r) => a + r.score, 0) / rows.length;
      sum.textContent = `${rows.length} score${rows.length === 1 ? '' : 's'} signed for puzzle ${day}, averaging ${avg.toFixed(1)}/5. Read live from Solana.`;
      list.replaceChildren(...rows.slice(0, 10).map((r) => {
        const li = document.createElement('li');
        const sq = [...r.grid].map((c) => `<i class="${c === '🟩' ? 'r' : ''}"></i>`).join('');
        const t = r.time ? new Date(r.time * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC' : '';
        li.innerHTML = `<b>${r.score}/5</b><span class="sq">${sq}</span><time>${t}</time><a target="_blank" rel="noopener" href="https://solscan.io/tx/${r.sig}">${r.sig.slice(0, 6)}…</a>`;
        return li;
      }));
    } catch { sum.textContent = 'Couldn’t reach Solana to read the board. Try again in a minute.'; }
  };
  draw();
  btn.onclick = async () => {
    btn.disabled = true; btn.textContent = 'Waiting for your wallet…';
    try {
      const { sig } = await signScore(memoText(day, score, grid));
      const s = store.read(); s.signed = { ...(s.signed || {}), [day]: sig }; store.write(s);
      btn.hidden = true;
      note.innerHTML = `Signed. <a href="https://solscan.io/tx/${sig}" target="_blank" rel="noopener">See it on Solscan</a>.`;
      await draw();
    } catch (e) {
      btn.disabled = false; btn.textContent = 'Sign my score on Solana';
      note.textContent = /reject|cancel|denied/i.test(e.message) ? 'Cancelled in your wallet. Nothing was sent.' : e.message;
    }
  };
}

/* ================================================================= data */

function renderData() {
  const m = MODEL.metrics;
  $('#data-summary').textContent = `${STATS.n.toLocaleString('en-US')} pump.fun graduations, sampled from CoinGecko’s onchain data by the day their PumpSwap pool opened (${DATA.meta.window[0]} to ${DATA.meta.window[1]} days before the first build), dead ones included. ${STATS.alive.toLocaleString('en-US')} of them (${Math.round((100 * STATS.alive) / STATS.n)}%) were alive at day 30. A GitHub Action adds each new day of graduations from the CoinGecko API as they turn 35 days old.`;
  const per100 = Math.round((100 * STATS.alive) / STATS.n);
  $('#waffle').replaceChildren(...Array.from({ length: 100 }, (_, i) => { const d = document.createElement('i'); if (i < per100) d.className = 'alive'; return d; }));
  $('#waffle').setAttribute('aria-label', `${per100} of every 100 graduations were alive at day 30`);
  $('#waffle-cap').textContent = `Out of every 100 pump.fun graduations, ${per100} were still alive 30 days later.`;
  // Show the signals whose buckets differ most in survival rate.
  const spread = (key) => {
    const rates = STATS.features[key].buckets.filter((b) => b.n >= 50).map((b) => b.alive / b.n);
    return rates.length ? Math.max(...rates) - Math.min(...rates) : 0;
  };
  const keys = Object.keys(STATS.features).sort((a, b) => spread(b) - spread(a)).slice(0, 4);
  $('#rates').replaceChildren(...keys.map((key) => {
    const fs = STATS.features[key];
    const box = document.createElement('div'); box.className = 'rate';
    const h = document.createElement('p'); h.className = 'rate-title'; h.textContent = fs.label;
    const rows = document.createElement('div'); rows.className = 'rate-rows';
    const maxRate = Math.max(...fs.buckets.map((b) => (b.n ? b.alive / b.n : 0)), 0.01);
    fs.buckets.forEach((b, i) => {
      if (!b.n) return;
      const rate = b.alive / b.n;
      const row = document.createElement('div'); row.className = 'rate-row';
      row.innerHTML = '<span></span><span class="rate-bar"><span class="rate-fill"></span></span><span class="rate-pct"></span>';
      row.children[0].textContent = bucketLabel(key, i);
      row.children[1].firstChild.style.width = (100 * rate / maxRate) + '%';
      row.children[2].textContent = Math.round(rate * 100) + '%';
      row.title = `${b.alive} of ${b.n} tokens`;
      rows.append(row);
    });
    box.append(h, rows); return box;
  }));
  renderMethod();
  const note = document.createElement('p'); note.className = 'rates-note';
  note.innerHTML = 'Share of graduations still alive at day 30, by what they looked like on day one. The four signals that separate survivors most. <a class="attrib" href="https://www.coingecko.com/en/api" target="_blank" rel="noopener">Data provided by CoinGecko</a>.';
  $('#rates').prepend(note);
}

/* ========================================================== check a bag */

const bag = { form: $('#bag-form'), addr: $('#bag-addr'), go: $('#bag-go'), connect: $('#bag-connect'), progress: $('#bag-progress'), error: $('#bag-error'), list: $('#bag-list'), tpl: $('#bag-tpl') };
const isAddress = (s) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
let lastCall = 0;
async function gt(path) { // keyless CoinGecko onchain API: stay under 30 calls a minute
  for (let attempt = 0; attempt < 3; attempt++) {
    const wait = lastCall + 2100 - Date.now(); if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
    let res;
    // A rate-limited answer arrives without CORS headers, so the browser reports it as a network error.
    try { res = await fetch(GT + path); } catch { await new Promise((r) => setTimeout(r, 4000 * (attempt + 1))); continue; }
    if (res.status === 429) { await new Promise((r) => setTimeout(r, 4000 * (attempt + 1))); continue; }
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`CoinGecko returned ${res.status}.`);
    return res.json();
  }
  throw new Error('CoinGecko is rate limiting this browser. Wait a minute and try again.');
}

bag.connect.addEventListener('click', async () => {
  const p = window.phantom?.solana || window.solflare || window.backpack?.solana || (window.solana?.connect ? window.solana : null);
  if (!p) { showBagError('No Solana wallet found in this browser. Paste an address instead.'); return; }
  try { const r = await p.connect(); const pk = (r?.publicKey || p.publicKey)?.toString(); bag.addr.value = pk; checkBag(pk); }
  catch { showBagError('The wallet did not connect. Paste an address instead.'); }
});
const EXAMPLE = 'B34nXKzCgsJb9ChLuSHPRpXLE3WFSWyeT8Cqkzzmpump'; // a recent graduate, for anyone without a bag
$('#bag-example').addEventListener('click', async () => {
  // Prefer a token that finished its first day yesterday; it is already scored, so the answer is instant.
  const j = await loadRecent();
  const now = Date.now();
  const pick = (j?.tokens || []).filter((t) => now - Date.parse(t.createdAt) < 48 * HOUR * 1000 && t.now?.liq > 5000 && presentable(t)).sort((a, b) => b.f.vol24 - a.f.vol24)[0];
  const mint = pick?.mint || EXAMPLE;
  bag.addr.value = mint; checkBag(mint);
});
bag.form.addEventListener('submit', (e) => { e.preventDefault(); checkBag(bag.addr.value.trim()); });
function showBagError(m) { bag.error.textContent = m; bag.error.hidden = false; }

async function checkBag(addr) {
  bag.error.hidden = true; bag.list.replaceChildren();
  if (!isAddress(addr)) { showBagError('That isn’t a Solana address.'); return; }
  bag.go.disabled = true; bag.progress.hidden = false;
  const say = (m) => { bag.progress.textContent = m; };
  try {
    say('Reading the wallet…');
    let mints = [];
    // A token mint and a wallet look the same; ask Solana which one this is.
    const isMint = await readMint(addr);
    const h = isMint ? null : await fetch(`${JUP}/ultra/v1/holdings/${addr}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (isMint) mints = [addr];
    else if (h?.tokens && Object.keys(h.tokens).length) {
      mints = Object.entries(h.tokens).filter(([m, a]) => m.endsWith('pump') && !a.some((x) => x.excludeFromNetWorth) && a.some((x) => Number(x.amount) > 0)).map(([m]) => m);
      if (!mints.length) { say(''); showBagError('This wallet holds no pump.fun tokens. Day One only reads pump.fun graduates.'); return; }
    } else { say(''); showBagError('This wallet holds no tokens.'); return; }
    // Tokens the daily build has already scored come back instantly; read at most 5 others live.
    const rec = await recentMap();
    mints = [...mints.filter((m) => rec.has(m)).slice(0, 20), ...mints.filter((m) => !rec.has(m)).slice(0, 5)];
    const results = [];
    for (const [i, mint] of mints.entries()) {
      say(`Reading day one for token ${i + 1} of ${mints.length}…`);
      results.push(await readToken(mint).catch((e) => ({ mint, error: e.message })));
      renderBag(results);
    }
    say(mints.length > 1 ? `Checked ${mints.length} pump.fun tokens.` : '');
  } catch (e) { showBagError(e.message); }
  finally { bag.go.disabled = false; if (!bag.progress.textContent) bag.progress.hidden = true; }
}

// Who still controls the token, read straight from its mint account on Solana.
async function readMint(mint) {
  try {
    const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [mint, { encoding: 'jsonParsed' }] }) }).then((x) => x.json());
    const parsed = r?.result?.value?.data?.parsed;
    if (parsed?.type !== 'mint') return null;
    return { mintAuthority: !!parsed.info.mintAuthority, freezeAuthority: !!parsed.info.freezeAuthority };
  } catch { return null; }
}

// Every graduation of the last 35 days, already read and scored by the GitHub Action.
let recentP;
const loadRecent = () => (recentP ||= fetch('data/recent.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null));
// The last 30 days of graduations, compact, for Check your bag.
let indexP;
const loadIndex = () => (indexP ||= fetch('data/index.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
  .then((j) => new Map((j?.tokens || []).map(([pool, mint, symbol, name, image, createdAt, f, auth, liq]) => [mint, { pool, mint, symbol, name, image, createdAt, f, auth, now: { liq } }]))));
async function recentMap() {
  const [idx, j] = await Promise.all([loadIndex(), loadRecent()]);
  for (const t of j?.tokens || []) idx.set(t.mint, t);
  return idx;
}

async function readToken(mint) {
  const rec = (await recentMap()).get(mint);
  if (rec) {
    const age = (Date.now() - Date.parse(rec.createdAt)) / DAY / 1000;
    const mintAcc = await readMint(mint).catch(() => null);
    return { mint, symbol: rec.symbol, name: rec.name, image: rec.image, age, status: age > 30 ? 'past' : 'young', f: rec.f, p: predict(rec.f, MODEL), liq: rec.now?.liq ?? null, mintAcc };
  }
  const pools = await gt(`/networks/solana/tokens/${mint}/pools?page=1&include=base_token`);
  const inc = new Map((pools?.included || []).map((x) => [x.id, x.attributes]));
  const ps = (pools?.data || []).filter((p) => p.relationships?.dex?.data?.id === 'pumpswap' && p.relationships?.base_token?.data?.id === `solana_${mint}`);
  const base = inc.get(`solana_${mint}`) || {};
  const out = { mint, symbol: base.symbol || mint.slice(0, 4), name: base.name, image: base.image_url !== 'missing.png' ? base.image_url : null };
  if (!ps.length) return { ...out, status: 'not-graduated' };
  const pool = ps.sort((a, b) => Date.parse(a.attributes.pool_created_at) - Date.parse(b.attributes.pool_created_at))[0];
  const createdAt = pool.attributes.pool_created_at;
  const age = (Date.now() - Date.parse(createdAt)) / DAY / 1000;
  out.age = age;
  if (age < 1) return { ...out, status: 'too-new' };
  const t0 = Math.floor(Date.parse(createdAt) / 1000);
  const ohlcv = await gt(`/networks/solana/pools/${pool.attributes.address}/ohlcv/hour?aggregate=1&limit=30&currency=usd&token=base&before_timestamp=${t0 + 25 * HOUR}`);
  const info = await gt(`/networks/solana/tokens/${mint}/info`);
  // Supply from the pool's own numbers (FDV ÷ price) saves a call against the rate limit.
  const pa = pool.attributes;
  const supply = Number(pa.fdv_usd) && Number(pa.base_token_price_usd) ? Number(pa.fdv_usd) / Number(pa.base_token_price_usd) : null;
  const liqNow = (pools?.data || []).reduce((s, p) => s + (Number(p.attributes.reserve_in_usd) || 0), 0);
  const list = (ohlcv?.data?.attributes?.ohlcv_list || []).map(([t, o, hi, l, c, v]) => ({ t, o, h: hi, l, c, v })).sort((a, b) => a.t - b.t)
    .filter((x) => x.t >= Math.floor(t0 / HOUR) * HOUR && x.t < t0 + 24 * HOUR);
  if (!list.some((x) => Number(x.v) > 0)) return { ...out, status: 'no-data' };
  const start = Math.floor(t0 / HOUR) * HOUR; let prev = list[0]?.o ?? null; const candles = [];
  for (let i = 0; i < 24; i++) { const t = start + i * HOUR; const k = list.find((x) => x.t === t); if (k) { candles.push(k); prev = k.c; } else candles.push({ t, o: prev, h: prev, l: prev, c: prev, v: 0 }); }
  const ia = info?.data?.attributes || {};
  const f = features(candles, { twitter: !!ia.twitter_handle, telegram: !!ia.telegram_handle, website: !!(ia.websites || []).length }, supply);
  const mintAcc = await readMint(mint);
  return { ...out, status: age > 30 ? 'past' : 'young', f, p: predict(f, MODEL), liq: liqNow, mintAcc };
}

// One plain sentence for people who don't read odds every day.
function verdict(p) {
  if (p < 0.03) return 'In plain words: almost every token like this was dead within a month.';
  if (p < 0.08) return 'In plain words: most tokens like this were dead within a month.';
  if (p < 0.2) return 'In plain words: a better start than most, but most like it still died.';
  return 'In plain words: one of the strongest starts. Even so, most tokens like it died.';
}

function renderBag(results) {
  bag.list.replaceChildren(...results.map((r) => {
    const n = bag.tpl.content.firstElementChild.cloneNode(true);
    const img = $('.bag-img', n); if (r.image) img.src = r.image; else img.style.visibility = 'hidden';
    $('.bag-name', n).textContent = r.symbol ? '$' + r.symbol + (r.name ? ` (${r.name})` : '') : `${r.mint.slice(0, 4)}…${r.mint.slice(-4)}`;
    const odds = $('.bag-odds', n), s = $('.bag-sentence', n), why = $('.bag-why', n);
    if (r.error) { s.textContent = r.error; odds.remove(); return n; }
    if (r.status === 'not-graduated') { s.textContent = 'Still on the pump.fun bonding curve, or traded somewhere other than PumpSwap. Day One only reads graduates.'; odds.remove(); return n; }
    if (r.status === 'no-data') { s.textContent = 'CoinGecko has no trades for its first 24 hours, so Day One can’t read its day one.'; odds.remove(); return n; }
    if (r.status === 'too-new') { s.textContent = 'Graduated less than 24 hours ago. Its day one isn’t over yet; check back tomorrow.'; odds.remove(); return n; }
    const ageTxt = `Graduated ${Math.floor(r.age)} day${Math.floor(r.age) === 1 ? '' : 's'} ago`;
    if (r.status === 'past') s.textContent = `${ageTxt}, so it is already past day 30. On day one, the model would have given it ${pct(r.p)}. It has ${fmtUsd(r.liq)} of liquidity today.`;
    else s.textContent = `${ageTxt}. Tokens that looked like this on their first day were alive at day 30 about ${pct(r.p)} of the time. ${verdict(r.p)}`;
    odds.innerHTML = `${Math.round(r.p * 100)}%<small>alive at day 30</small>`;
    for (const x of reasons(r.f, MODEL, 2)) { const li = document.createElement('li'); li.textContent = baseRateSentence(x.key, r.f[x.key]); why.append(li); }
    if (r.mintAcc) {
      const li = document.createElement('li');
      li.textContent = r.mintAcc.mintAuthority || r.mintAcc.freezeAuthority
        ? `On Solana right now, its creator can still ${[r.mintAcc.mintAuthority && 'mint more', r.mintAcc.freezeAuthority && 'freeze your tokens'].filter(Boolean).join(' and ')}.`
        : 'On Solana right now, its creator can no longer mint more of it or freeze your tokens.';
      why.append(li);
    }
    return n;
  }));
}

// Token logos live on third-party hosts; hide any that fail rather than show a broken icon.
document.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.style.visibility = 'hidden'; }, true);

// Mark the section you are reading in the header.
const navLinks = [...document.querySelectorAll('.top-nav a')];
const seen = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) navLinks.forEach((a) => a.toggleAttribute('aria-current', a.hash === '#' + e.target.id));
}, { rootMargin: '-40% 0px -55% 0px' });
['play', 'fresh', 'bag', 'data'].forEach((id) => { const el = document.getElementById(id); if (el) seen.observe(el); });

/* ================================================================= boot */

loadData().then(() => {
  renderIntro(); renderData(); setTimeout(() => showFresh().catch(() => {}), 600);
  const q = new URLSearchParams(location.search);
  if (q.get('check') && isAddress(q.get('check'))) { bag.addr.value = q.get('check'); checkBag(q.get('check')); }
}).catch(() => {
  els.introNote.textContent = 'The data didn’t load. Refresh the page to try again.';
  els.start.disabled = true;
});
