# Day One

**Every Solana token looks alive on day one. Can you tell which ones live?**

Day One is a daily game. Each day it shows you five real Solana tokens exactly as they looked in the 24 hours after they graduated from pump.fun: the price chart, the volume, the socials, who still controls the mint. You guess whether each one was still alive 30 days later. Then it shows you what actually happened, what the token is worth today (live from CoinGecko), and what the numbers say about tokens that looked the same.

Underneath the game is a dataset of thousands of pump.fun graduations from CoinGecko’s onchain data, dead ones included, rebuilt daily, and a small model trained on it. The same model scores **Yesterday’s graduates**, every token that has just finished its first day, and powers **Check your bag**: paste a wallet and Day One reads the first day of every recent pump.fun token in it and tells you how tokens like it turned out.

- **Live app:** https://gyfps.github.io/day-one/
- **Demo video (2 min):** [on X](https://x.com/edklwdjagio/status/2130079316884984020) (also in [docs/demo.mp4](docs/demo.mp4))
- **Track:** Consumer Apps, Long Tail hackathon (CoinGecko API × Superteam), 1–15 December 2026
- Everything in this repository was written from 3 December 2026, during the hackathon window.
- [Data provided by CoinGecko](https://www.coingecko.com/en/api)

## For judges: 60 seconds

1. Open https://gyfps.github.io/day-one/ and press **Play today’s five**. Five real pump.fun graduations, the same for everyone today, each shown exactly as its first 24 hours looked.
2. Guess one (**L** / **D** on a keyboard). The card is stamped with what really happened, today’s price live from CoinGecko, the model’s odds and the signals that mattered, each with its base rate.
3. Scroll to **Yesterday’s graduates**: every token that finished its first day in the last 24 hours, scored by the same model, rebuilt every hour.
4. In **Check your bag** press **try a recent graduate** (or paste any wallet) to score real holdings.

| Criterion | In Day One |
|---|---|
| Usefulness | Teaches the one fact that loses newcomers money on Solana’s long tail: of 5,137 pump.fun graduations in the dataset (14 Dec 2026), only 219 (4.3%) were still alive at day 30. Two minutes a day, no jargon, one question per token, and the same model then scores the tokens you actually hold. |
| CoinGecko data at work | Every number comes from CoinGecko’s onchain API: the Analyst-only megafilter samples pools by age, dead ones included (no survivor bias); hourly and daily OHLCV give day one and day 30; token info gives socials and authorities; live prices on every reveal. |
| Execution | Live, static, keyless page; the dataset rebuilds daily and Yesterday’s graduates hourly in GitHub Actions. The model is tested on held-out tokens: AUC 0.79, and its top tenth survived at 19%, 4.5 times the base rate. |
| Solana integration | Every token is a Solana SPL token in a PumpSwap pool; mint and freeze authority read from the chain; scores signed as a Memo from your own wallet and the daily board rebuilt from the chain, with no server. |
| Design and demo | One card at a time, readable on a phone, keyboard shortcuts, shareable result grid; 2-minute demo linked above. |

![Day One: today's five tokens, face down](docs/home.png)

| The reveal | Your five, and the board on Solana |
|---|---|
| ![A card stamped with its real outcome, today's price and the base rates](docs/reveal.png) | ![The end screen: the five tokens, you vs. the model, and the daily board read from Solana](docs/done.png) |

On a phone:

![Day One on a phone: home, a card and a reveal](docs/phone.png)

## Why

Graduating from pump.fun feels like making it. It isn’t. Of the 5,137 graduations in the dataset (build of 14 December 2026), only 219 (4.3%) were still trading $1,000 a day at day 30 without having lost 90% of their first-day price. Most people learn this by losing money. Day One lets you learn it in two minutes a day, on real tokens, with the outcome hidden until you commit to a guess.

It is built for people who are new to Solana’s long tail: no jargon on the cards, one question per token, and every number explained in a sentence.

## How to use it

1. Open the app and press **Play today’s five**. Everyone gets the same five tokens each day (UTC).
2. Read the card: day-one chart, volume, market cap after 24 hours, how much of the day’s volume came in the first two hours, social links, and whether the creator can still mint or freeze.
3. Answer **It lived** or **It died** (or press L / D).
4. The card is stamped with the real outcome. You see where it traded at day 30, where it trades today, the model’s odds, and the two or three signals that mattered most, each with its base rate.
5. At the end, see all five with their real outcomes, compare your score with the model’s, and share your grid.
6. Optionally, **sign your score on Solana** from your wallet. Today’s board lists every signed score, read straight from the chain.
7. Scroll to **Yesterday’s graduates**: every pump.fun token that finished its first day in the last 24 hours, ranked by how often tokens with the same kind of day one survived. Tokens already 90% down are counted, not ranked.
8. Then **Check your bag**, paste a wallet (or connect Phantom, Solflare or Backpack), and see the survival odds for each pump.fun token you hold that graduated in the last 30 days. No bag? Press **try a recent graduate**.

## How Coingecko API is used

CoinGecko is the only source of market data, in two places.

**Building the dataset** (`scripts/build.mjs` daily and `scripts/recent.mjs` every hour, run by a GitHub Action with the hackathon Analyst key):

| Endpoint | Used for |
|---|---|
| `GET /onchain/pools/megafilter?networks=solana&dexes=pumpswap&pool_created_hour_min&pool_created_hour_max&sort=pool_created_at_desc` | Sampling PumpSwap pools by creation time, alive or dead: up to 80 for each day of age between 35 and 95 days for the cohort, and every pool 25 to 48 hours old for Yesterday’s graduates. This Analyst-only endpoint is what avoids a survivor-biased sample: filtering by age, not by volume, brings dead pools back too. |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour?before_timestamp=…` | The 24 hourly candles after the pool opened: the whole “day one” |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/day?before_timestamp=…` | Price and volume around day 30: the outcome |
| `GET /onchain/networks/solana/tokens/{address}/info` | Socials, mint and freeze authority |
| `GET /onchain/networks/solana/tokens/multi/{addresses}` | Supply (for market cap), and today’s price and liquidity for every recent graduation, 50 per call |

**In the app** (keyless, through CoinGecko’s public onchain API):

| Endpoint | Used for |
|---|---|
| `GET /networks/solana/tokens/{address}` | “Where is it today?” on every revealed card |
| `GET /networks/solana/tokens/{address}/pools` | Finding the PumpSwap pool and graduation time of a wallet token the build hasn’t scored yet |
| `GET /networks/solana/pools/{pool}/ohlcv/hour` | Reading that token’s day one |
| `GET /networks/solana/tokens/{address}/info` | Its social links |

Every screen that shows CoinGecko data carries “Data by CoinGecko API”.

## How Solana is used

- **The subject is Solana itself.** Every token in the game is an SPL token that graduated from pump.fun’s bonding curve into a PumpSwap pool on Solana mainnet; the charts are that pool’s onchain trades.
- **A daily board with no server.** Signing your score sends one transaction from your own wallet: a Memo instruction with the result (`Day One #4 3/5 🟩🟥🟩🟩🟥`) and a zero-lamport self-transfer that carries the board’s address (`GH6ZYLcfB8r3dxBa8dyLtq6v8cnyfw3j6XB5TBM86Rv7`, which has no keypair) as a read-only account. The board is one `getSignaturesForAddress` call on that address, which returns each transaction’s memo. Anyone can rebuild it from the chain; Day One stores nothing. Cost: the 0.000005 SOL network fee. (`lib/board.js`)
- **Wallets:** connect Phantom, Solflare or Backpack (or paste any address) to check your own bag. Balances come from Jupiter’s index of Solana token accounts. Tokens the build has already scored come back instantly; others are read live.
- **Mint accounts:** for each token in your bag, Day One reads its mint account straight from a Solana RPC (`getAccountInfo`, jsonParsed) and tells you whether the creator can still mint more or freeze your tokens.
- Apart from the optional score memo, nothing is signed and nothing is sent.

## The data and the model

*The tables in this section are from the build of 8 December 2026 (3,790 graduations). The daily build keeps adding tokens as they turn 35 days old: the build of 14 December has 5,137, of which 219 (4.3%) were alive at day 30, and the live page always shows the latest.*

**The cohort.** 3,790 pump.fun graduations: PumpSwap pools paired with SOL whose token is a pump.fun mint, sampled with the megafilter endpoint by pool age, up to 80 pools for each day of age between 35 and 95 days, dead pools included. Sampling by creation time rather than by volume or liquidity is what keeps the dead ones in; a sample of tokens that are still trading would say nothing about survival. The window starts at 35 days so that every token has a full 30 days of history, and the daily Action adds each new day as it ages in.

**Alive at day 30** means the token’s main pool still averaged at least $1,000 of volume a day around day 30, and its price was no more than 90% below where it closed its first day. 190 of 3,790 (5.0%) pass.

**What day one says** (share still alive at day 30, from `data/stats.json`; buckets with at least 100 tokens):

| Day-one signal | Worst bucket | Best bucket |
|---|---|---|
| Share of day-one volume in the first 2 hours | over 95%: **0.6%** (1,531 tokens) | 50% or less: **10.4%** (815 tokens) |
| Close after 24h vs. its peak | 5% or less: **0.9%** (2,203 tokens) | 30–60%: **17.7%** (277 tokens) |
| Hours with no trades | more than 10: **0.6%** (930 tokens) | none: **9.9%** (1,611 tokens) |
| Market cap after 24h | $10k or less: **0.9%** (2,645 tokens) | $100k–$300k: **24.8%** (145 tokens) |
| Social links | none: **4.2%** (650 tokens) | all three: **13.5%** (304 tokens) |

Two numbers worth sitting with: 2,203 of the 3,790 graduations (58%) closed their first day 95% or more below their peak, and 1,531 (40%) did over 95% of their first-day volume in the first two hours. Almost none of either group survived.

**The model** is a logistic regression on nine day-one signals (volume, early-volume share, peak, close vs. peak, close vs. open, volume fade, quiet hours, market cap, socials), standardised, with L2. It is evaluated honestly: trained on the oldest 75% of graduations and tested on the newest 25%, which it never saw.

| Held-out test (948 newest tokens) | |
|---|---|
| AUC | **0.81** |
| Survival among the 10% it rates highest | **22%** (vs. 5% base rate) |

It is also calibrated: split the test tokens into five equal groups by score, from least to most liked, and the share alive at day 30 was 0%, 1.1%, 2.6%, 7.4%, 15%, against predictions of 1.0%, 1.9%, 3.0%, 5.6%, 14%.

Accuracy is not the headline because “everything dies” is already right 95% of the time. What the model does well is ranking: a token it likes is about 4 times more likely to survive than average. In the game it is your opponent; in Yesterday’s graduates and Check your bag it gives the odds.

**Recent graduations.** Every hour `scripts/recent.mjs` pages through the megafilter over pools 25 to 48 hours old, newest first, until it reaches one it has seen. Fresh PumpSwap pools arrive by the thousand each day and most are not pump.fun tokens; the latest run kept about 330 pump.fun graduations a day that traded at least $5k on day one. Each gets its day one read and scored, and is kept for 30 days in `data/index.json` so Check your bag can answer without calling any API; the last three days, with today’s price, go to `data/recent.json`.

Everything is in `data/`: `cohort.json` (every token with its 24 hourly candles, features and outcome), `model.json` (weights, scaling and the test metrics), `stats.json` (the base-rate tables) `recent.json` (the last three days of graduations, scored, with candles) and `index.json` (30 days of graduations, scored, compact, for Check your bag). The numbers in this README are from the build of 7 December 2026; the dataset grows every day.

## Run it

The app is static: open `index.html` through any web server.

```bash
git clone https://github.com/gyfps/day-one && cd day-one
python3 -m http.server 8000   # then open http://localhost:8000
```

To rebuild the dataset you need a CoinGecko key with onchain Analyst access (the hackathon key works):

```bash
cp .env.example .env          # put your key in COINGECKO_API_KEY
set -a; . ./.env; set +a
node scripts/build.mjs        # Node 20+, no dependencies
node --test test/*.test.mjs
```

`node scripts/recent.mjs` adds the newest graduations to `data/recent.json` and `data/index.json` (`BACKFILL_DAYS=30` fills the last 30 days on a first run). The GitHub Action in `.github/workflows/build-data.yml` runs the build every day and the recent step every hour, with the key stored as a repository secret, and commits `data/`.

## Files

| Path | What it is |
|---|---|
| `index.html`, `styles.css`, `app.js` | The app |
| `lib/dayone.js` | Day-one features, the outcome rule and the model, shared by the app and the build |
| `lib/board.js` | The daily board on Solana: builds the score memo, reads the board |
| `scripts/cohort.mjs` | CoinGecko calls for the dataset |
| `scripts/train.mjs` | Logistic regression, time-split evaluation, base-rate tables |
| `scripts/build.mjs` | Incremental daily build of the cohort and the model |
| `scripts/recent.mjs` | Recent graduations, scored, every hour |
| `scripts/demo.py` | Records the demo video and the screenshots in `docs/` |
| `data/` | `cohort.json`, `model.json`, `stats.json`, `recent.json`, `index.json` |
| `test/` | Unit tests |

## Limits

- Day one is noisy. The model is better than guessing and still wrong most of the time; the app says so.
- “Alive” is a rule, not a judgement: at least $1,000 a day of volume around day 30, and not more than 90% below the first-day close.
- Social links and mint authority are read today, not as they were on day one.
- Only pump.fun graduations to PumpSwap are covered (mints ending in `pump`, paired with SOL).
- The cohort is a sample, not a census. The megafilter returns fewer pools for older days than for fresh ones, so the cohort and the fresh graduations are not drawn the same way, and the odds for new tokens are estimates from the older population.
- Scores on the board are self-reported: the memo says what the player says they scored.

Not financial advice. Data by CoinGecko API.

MIT licence.
