// Day One — cohort builder.
//
// Builds the dataset behind the game: every sampled Solana token that graduated
// from pump.fun to PumpSwap 35–95 days ago, described *only* by what anyone could
// see in its first 24 hours, plus what had happened to it 30 days later.
//
// Runs in Node 20+ (GitHub Action, scripts/build.mjs) and in a browser (for
// debugging). Needs a CoinGecko API key with onchain Analyst access, because the
// cohort is sampled with the megafilter endpoint.

import { HOUR, DAY, round } from '../lib/dayone.js';
export { HOUR, DAY };

export function makeCg({ key, plan = 'pro', fetchImpl = globalThis.fetch, rpm = 400, log = () => {} }) {
  const base = plan === 'pro' ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3';
  const header = plan === 'pro' ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key';
  const gap = Math.ceil(60000 / rpm);
  let last = 0, calls = 0;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function get(path, { allow404 = true } = {}) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const wait = last + gap - Date.now();
      if (wait > 0) await sleep(wait);
      last = Date.now(); calls++;
      let res;
      try { res = await fetchImpl(base + path, { headers: { accept: 'application/json', [header]: key } }); }
      catch (e) { log(`network error ${e.message}, retrying`); await sleep(2000 * (attempt + 1)); continue; }
      if (res.status === 429 || res.status >= 500) { await sleep(3000 * (attempt + 1)); continue; }
      if (res.status === 404 && allow404) return null;
      if (!res.ok) throw new Error(`CoinGecko ${res.status} on ${path.split('?')[0]}: ${(await res.text()).slice(0, 200)}`);
      return res.json();
    }
    throw new Error(`CoinGecko kept failing on ${path.split('?')[0]}`);
  }
  return { get, calls: () => calls };
}

/* ----------------------------------------------------------- 1. sampling */

// One megafilter query per day-wide slice of pool age, `pages` pages each.
// Sorting by creation time inside a 24h slice gives an even spread through the day.
export async function samplePools(cg, { fromDays = 35, toDays = 95, pages = 2, dex = 'pumpswap', log = () => {} }) {
  const pools = new Map();
  for (let d = fromDays; d < toDays; d++) {
    for (let page = 1; page <= pages; page++) {
      const q = new URLSearchParams({
        networks: 'solana', dexes: dex, include: 'base_token,quote_token', sort: 'pool_created_at_desc',
        pool_created_hour_min: String(d * 24), pool_created_hour_max: String((d + 1) * 24), page: String(page),
      });
      const j = await cg.get(`/onchain/pools/megafilter?${q}`);
      const inc = new Map((j?.included || []).map((x) => [x.id, x.attributes]));
      for (const p of j?.data || []) {
        const a = p.attributes;
        const base = inc.get(p.relationships?.base_token?.data?.id);
        const quote = inc.get(p.relationships?.quote_token?.data?.id);
        if (!base || !quote || quote.symbol !== 'SOL') continue;
        pools.set(a.address, {
          pool: a.address, mint: base.address, name: base.name, symbol: base.symbol, image: base.image_url,
          createdAt: a.pool_created_at,
        });
      }
      if (!j?.data?.length || j.data.length < 20) break;
    }
    log(`age ${d}d: ${pools.size} pools so far`);
  }
  return [...pools.values()];
}

/* ------------------------------------------------------- 2. one token */


// Hourly candles for the first 24 hours after the pool opened, oldest first.
export async function dayOneCandles(cg, pool, createdAtIso) {
  const t0 = Math.floor(Date.parse(createdAtIso) / 1000);
  const before = t0 + 25 * HOUR;
  const j = await cg.get(`/onchain/networks/solana/pools/${pool}/ohlcv/hour?aggregate=1&limit=30&currency=usd&token=base&before_timestamp=${before}`);
  const list = (j?.data?.attributes?.ohlcv_list || [])
    .map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v }))
    .filter((k) => k.t >= t0 - HOUR && k.t < t0 + 24 * HOUR)
    .sort((a, b) => a.t - b.t);
  // Fill silent hours (no trades) so the series always has 24 points.
  const out = [];
  const start = Math.floor(t0 / HOUR) * HOUR;
  let prev = list[0]?.o ?? null;
  for (let i = 0; i < 24; i++) {
    const t = start + i * HOUR;
    const k = list.find((x) => x.t === t);
    if (k) { out.push(k); prev = k.c; } else out.push({ t, o: prev, h: prev, l: prev, c: prev, v: 0 });
  }
  return out.some((k) => k.o) ? out : null;
}

// Daily candles around day 30 → did it live?
export async function dayThirty(cg, pool, createdAtIso) {
  const t0 = Math.floor(Date.parse(createdAtIso) / 1000);
  const j = await cg.get(`/onchain/networks/solana/pools/${pool}/ohlcv/day?aggregate=1&limit=6&currency=usd&token=base&before_timestamp=${t0 + 32 * DAY}`);
  const list = (j?.data?.attributes?.ohlcv_list || []).map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v })).sort((a, b) => a.t - b.t);
  const near = list.filter((k) => k.t >= t0 + 27 * DAY && k.t <= t0 + 31 * DAY);
  const lastBefore = list.filter((k) => k.t <= t0 + 31 * DAY).pop() || null;
  return {
    close: lastBefore?.c ?? null, closeAt: lastBefore?.t ?? null,
    volume: near.reduce((s, k) => s + (k.v || 0), 0) / Math.max(1, near.length),
    tradedDays: near.filter((k) => k.v > 0).length,
  };
}

export async function tokenInfo(cg, mint) {
  const j = await cg.get(`/onchain/networks/solana/tokens/${mint}/info`);
  const a = j?.data?.attributes;
  if (!a) return null;
  return {
    twitter: !!a.twitter_handle, telegram: !!a.telegram_handle, website: !!(a.websites || []).length,
    mintAuthority: a.mint_authority === 'yes', freezeAuthority: a.freeze_authority === 'yes',
    gtScore: a.gt_score ?? null, holdersNow: a.holders?.count ?? null,
  };
}

// Supply (for market cap) and today's price and liquidity, 50 tokens per call.
export async function tokensMulti(cg, mints) {
  const out = new Map();
  for (let i = 0; i < mints.length; i += 50) {
    const group = mints.slice(i, i + 50);
    const j = await cg.get(`/onchain/networks/solana/tokens/multi/${group.join(',')}`);
    for (const t of j?.data || []) {
      const a = t.attributes;
      out.set(a.address, {
        supply: Number(a.normalized_total_supply) || null,
        priceNow: Number(a.price_usd) || null,
        liquidityNow: Number(a.total_reserve_in_usd) || 0,
        volumeNow: Number(a.volume_usd?.h24) || 0,
      });
    }
  }
  return out;
}
