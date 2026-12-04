#!/usr/bin/env node
// Builds data/recent.json: every pump.fun graduation of the last 35 days whose day one is complete,
// scored with today's model. It powers "Yesterday's graduates" and makes Check your bag instant.
//
//   COINGECKO_API_KEY=CG-... node scripts/recent.mjs
//
// Incremental: a token's day one never changes, so known tokens keep their features and only
// their current price and liquidity are refreshed (50 tokens per call).

import { readFile, writeFile } from 'node:fs/promises';
import { makeCg, samplePools, dayOneCandles, tokenInfo, tokensMulti } from './cohort.mjs';
import { features, predict, round, HOUR, DAY } from '../lib/dayone.js';

const env = process.env;
const key = env.COINGECKO_API_KEY;
if (!key) { console.error('Set COINGECKO_API_KEY (see .env.example).'); process.exit(1); }
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const cg = makeCg({ key, plan: env.COINGECKO_PLAN || 'pro', rpm: Number(env.RPM || 400), log });
const KEEP_DAYS = 35, PAGES = Number(env.PAGES || 4);
const path = (f) => new URL(`../data/${f}`, import.meta.url);

const model = JSON.parse(await readFile(path('model.json'), 'utf8'));
let tokens = [];
try { tokens = JSON.parse(await readFile(path('recent.json'), 'utf8')).tokens; } catch { /* first run */ }
const now = Date.now();
tokens = tokens.filter((t) => now - Date.parse(t.createdAt) < KEEP_DAYS * DAY * 1000);
const known = new Set(tokens.map((t) => t.pool));

// After the first run only the newest age slices can hold anything new.
const toDays = tokens.length ? 3 : KEEP_DAYS;
const sampled = await samplePools(cg, { fromDays: 1, toDays, pages: PAGES, log });
const fresh = sampled.filter((p) => !known.has(p.pool) && now - Date.parse(p.createdAt) >= 25 * HOUR * 1000);
const young = sampled.filter((p) => now - Date.parse(p.createdAt) < 25 * HOUR * 1000).length;
log(`recent on disk ${tokens.length}, sampled ${sampled.length}, new ${fresh.length}, day one not complete yet ${young}`);
if (sampled.length) log(`sampled from ${sampled.at(-1).createdAt} to ${sampled[0].createdAt}`);

const supply = await tokensMulti(cg, fresh.map((p) => p.mint));
for (const p of fresh) {
  try {
    const candles = await dayOneCandles(cg, p.pool, p.createdAt);
    if (!candles) continue;
    const info = await tokenInfo(cg, p.mint);
    const f = features(candles, info, supply.get(p.mint)?.supply);
    if (!(f.vol24 > 0)) continue;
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
