#!/usr/bin/env node
// Builds data/recent.json: the last week of pump.fun graduations that traded at least $5k on day one, scored with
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
// A week of tokens that anyone actually traded keeps the file small enough to load in the page.
const KEEP_DAYS = Number(env.KEEP_DAYS || 7), MIN_VOL = 5000;
const path = (f) => new URL(`../data/${f}`, import.meta.url);

const model = JSON.parse(await readFile(path('model.json'), 'utf8'));
let tokens = [];
try { tokens = JSON.parse(await readFile(path('recent.json'), 'utf8')).tokens; } catch { /* first run */ }
const now = Date.now();
tokens = tokens.filter((t) => now - Date.parse(t.createdAt) < KEEP_DAYS * DAY * 1000 && t.f.vol24 >= MIN_VOL);
const known = new Set(tokens.map((t) => t.pool));

const MAX_PAGES = Number(env.MAX_PAGES || 250);
const fresh = [];
let pages = 0, seen = 0;
for (let page = 1; page <= MAX_PAGES; page++) {
  const q = new URLSearchParams({
    networks: 'solana', dexes: 'pumpswap', include: 'base_token,quote_token', sort: 'pool_created_at_desc',
    pool_created_hour_min: '25', pool_created_hour_max: '48', page: String(page),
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
  if (hitKnown || !j?.data?.length || j.data.length < 20) break;
}
log(`recent on disk ${tokens.length}; ${pages} megafilter pages, ${seen} pools, ${fresh.length} new pump.fun graduations`);
if (fresh.length) log(`new from ${fresh.at(-1).createdAt} to ${fresh[0].createdAt}`);

const supply = await tokensMulti(cg, fresh.map((p) => p.mint));
for (const p of fresh) {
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
  } catch (e) { log(`skip ${p.symbol}: ${e.message}`); }
}

// Today's price and liquidity for everything, and odds from the current model.
const live = await tokensMulti(cg, tokens.map((t) => t.mint));
for (const t of tokens) {
  const l = live.get(t.mint);
  t.now = l ? { price: l.priceNow, liq: round(l.liquidityNow, 3) } : null;
  t.p = round(predict(t.f, model), 4);
}
tokens.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
const meta = { builtAt: new Date().toISOString(), modelBuiltAt: model.meta?.builtAt, source: 'CoinGecko API (onchain)', apiCalls: cg.calls() };
await writeFile(path('recent.json'), JSON.stringify({ meta, tokens }));
log(`wrote ${tokens.length} recent graduations, ${cg.calls()} API calls`);
