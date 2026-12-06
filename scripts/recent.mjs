#!/usr/bin/env node
// Builds data/recent.json and data/index.json: the last 30 days of pump.fun graduations that traded at least $5k on day one, scored with
// today's model. It powers "Yesterday's graduates" and makes Check your bag instant.
//
// Fresh PumpSwap pools arrive by the thousand each day (most are not pump.fun tokens), so this
// pages through the megafilter newest-first over pools 25–48 hours old, keeps pump.fun mints
// paired with SOL, and stops at the first pool it has already seen.
//
//   COINGECKO_API_KEY=CG-... node scripts/recent.mjs
//
// Incremental: a token's day one never changes, so known tokens keep their features and only
// their current price and liquidity are refreshed (50 tokens per call).

import { readFile, writeFile } from 'node:fs/promises';
import { makeCg, dayOneCandles, tokenInfo, tokensMulti } from './cohort.mjs';
import { features, predict, round, HOUR, DAY } from '../lib/dayone.js';

const env = process.env;
const key = env.COINGECKO_API_KEY;
if (!key) { console.error('Set COINGECKO_API_KEY (see .env.example).'); process.exit(1); }
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const cg = makeCg({ key, plan: env.COINGECKO_PLAN || 'pro', rpm: Number(env.RPM || 400), log });
// Thirty days of tokens that anyone actually traded: enough for Check your bag to score most
// wallets without calling any API from the browser. The page loads two files: recent.json (the
// last three days, with candles, for Yesterday's graduates) and index.json (all of them, compact).
const KEEP_DAYS = Number(env.KEEP_DAYS || 30), MIN_VOL = 5000, FULL_HOURS = 72;
const BACKFILL = Number(env.BACKFILL_DAYS || 0);
const path = (f) => new URL(`../data/${f}`, import.meta.url);
const readJson = async (f) => { try { return JSON.parse(await readFile(path(f), 'utf8')); } catch { return null; } };

const model = JSON.parse(await readFile(path('model.json'), 'utf8'));
const now = Date.now();
const full = new Map(((await readJson('recent.json'))?.tokens || []).map((t) => [t.pool, t]));
let tokens = ((await readJson('index.json'))?.tokens || []).map(([pool, mint, symbol, name, image, createdAt, f, auth, liq]) =>
  ({ ...full.get(pool), pool, mint, symbol, name, image, createdAt, f, auth, now: full.get(pool)?.now || (liq ? { liq } : null) }));
for (const t of full.values()) if (!tokens.some((x) => x.pool === t.pool)) tokens.push(t);
tokens = tokens.filter((t) => now - Date.parse(t.createdAt) < KEEP_DAYS * DAY * 1000 && t.f?.vol24 >= MIN_VOL);
const known = new Set(tokens.map((t) => t.pool));

// Hourly: pools 25-48 hours old, newest first, until one we already have. Backfill: every pool
// from 25 hours to BACKFILL_DAYS old, skipping the ones we have.
const MAX_PAGES = Number(env.MAX_PAGES || (BACKFILL ? 5000 : 250));
const maxHour = BACKFILL ? BACKFILL * 24 : 48;
const fresh = [];
let pages = 0, seen = 0;
for (let page = 1; page <= MAX_PAGES; page++) {
  const q = new URLSearchParams({
    networks: 'solana', dexes: 'pumpswap', include: 'base_token,quote_token', sort: 'pool_created_at_desc',
    pool_created_hour_min: '25', pool_created_hour_max: String(maxHour), page: String(page),
  });
  const j = await cg.get(`/onchain/pools/megafilter?${q}`); pages++;
  const inc = new Map((j?.included || []).map((x) => [x.id, x.attributes]));
  let hitKnown = false;
  for (const p of j?.data || []) {
    const a = p.attributes; seen++;
    if (known.has(a.address)) { hitKnown = true; continue; }
    const base = inc.get(p.relationships?.base_token?.data?.id), quote = inc.get(p.relationships?.quote_token?.data?.id);
    if (!base?.address?.endsWith('pump') || quote?.symbol !== 'SOL') continue;
    fresh.push({ pool: a.address, mint: base.address, name: base.name, symbol: base.symbol, image: base.image_url, createdAt: a.pool_created_at });
  }
  if ((hitKnown && !BACKFILL) || !j?.data?.length || j.data.length < 20) break;
  if (page % 100 === 0) log(`page ${page}: ${seen} pools, ${fresh.length} new`);
}
log(`on disk ${tokens.length}; ${pages} megafilter pages, ${seen} pools, ${fresh.length} new pump.fun graduations`);
if (fresh.length) log(`new from ${fresh.at(-1).createdAt} to ${fresh[0].createdAt}`);

let added = 0;
for (let i = 0; i < fresh.length; i += 50) {
  const batch = fresh.slice(i, i + 50);
  const supply = await tokensMulti(cg, batch.map((p) => p.mint));
  for (const p of batch) {
    try {
      const candles = await dayOneCandles(cg, p.pool, p.createdAt);
      if (!candles) continue;
      const vol = candles.reduce((s, k) => s + (k.v || 0), 0);
      if (vol < MIN_VOL) continue;
      const info = await tokenInfo(cg, p.mint);
      const f = features(candles, info, supply.get(p.mint)?.supply);
      tokens.push({
        pool: p.pool, mint: p.mint, name: p.name, symbol: p.symbol, image: p.image && p.image !== 'missing.png' ? p.image : null,
        createdAt: p.createdAt, f, auth: info ? [info.mintAuthority ? 1 : 0, info.freezeAuthority ? 1 : 0] : null,
        c: candles.map((k) => round(k.c, 4)), o: round(candles[0].o, 4),
      });
      added++;
    } catch (e) { log(`skip ${p.symbol}: ${e.message}`); }
  }
  if (BACKFILL && i % 1000 === 0) log(`processed ${i + batch.length}/${fresh.length}, kept ${added}`);
}

// Today's price for the last three days of graduations every hour; liquidity for everything once a day.
const isFull = (t) => now - Date.parse(t.createdAt) < FULL_HOURS * HOUR * 1000;
const refreshAll = BACKFILL || new Date().getUTCHours() === 4 || env.REFRESH_ALL;
const live = await tokensMulti(cg, tokens.filter((t) => refreshAll || isFull(t)).map((t) => t.mint));
for (const t of tokens) {
  const l = live.get(t.mint);
  if (l) t.now = { price: l.priceNow, liq: round(l.liquidityNow, 3) };
  t.p = round(predict(t.f, model), 4);
}
// Three significant digits are plenty for odds and keep index.json small.
const slim = (f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, typeof v === 'number' ? Number(v.toPrecision(3)) : v]));
tokens.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
const meta = { builtAt: new Date().toISOString(), modelBuiltAt: model.meta?.builtAt, source: 'CoinGecko API (onchain)', apiCalls: cg.calls() };
await writeFile(path('recent.json'), JSON.stringify({ meta, tokens: tokens.filter(isFull) }));
await writeFile(path('index.json'), JSON.stringify({
  meta: { ...meta, fields: ['pool', 'mint', 'symbol', 'name', 'image', 'createdAt', 'f', 'auth', 'liq'] },
  tokens: tokens.map((t) => [t.pool, t.mint, t.symbol, t.name, t.image, t.createdAt, slim(t.f), t.auth, t.now?.liq ?? null]),
}));
log(`wrote ${tokens.filter(isFull).length} recent and ${tokens.length} indexed graduations (${added} new), ${cg.calls()} API calls`);
