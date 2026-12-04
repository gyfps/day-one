# Day One

**Every Solana token looks alive on day one. Can you tell which ones live?**

Day One is a daily game. Each day it shows you five real Solana tokens exactly as they looked in the 24 hours after they graduated from pump.fun: the price chart, the volume, the socials, who still controls the mint. You guess whether each one was still alive 30 days later. Then it shows you what actually happened, what the token is worth today (live from CoinGecko), and what the numbers say about tokens that looked the same.

Underneath the game is a dataset of every pump.fun graduation CoinGecko indexed over two months, rebuilt daily, and a small model trained on it. The same model powers **Check your bag**: paste a wallet and Day One reads the first day of every recent pump.fun token in it and tells you how tokens like it turned out.

- **Live app:** https://gyfps.github.io/day-one/
- **Demo video (2 min):** [docs/demo.mp4](docs/demo.mp4)
- **Track:** Consumer Apps, Long Tail hackathon (CoinGecko API × Superteam), 1–15 December 2026
- Everything in this repository was written from 3 December 2026, during the hackathon window.

![Day One: today's five tokens, face down](docs/home.png)

| The reveal | Your five, and the board on Solana |
|---|---|
| ![A card stamped with its real outcome, today's price and the base rates](docs/reveal.png) | ![The end screen: the five tokens, you vs. the model, and the daily board read from Solana](docs/done.png) |

On a phone:

![Day One on a phone: home, a card and a reveal](docs/phone.png)

## Why

Graduating from pump.fun feels like making it. It isn’t. Of the 3,647 graduations in the dataset, only 228 (6%) were still trading $1,000 a day at day 30 without having lost 90% of their first-day price. Most people learn this by losing money. Day One lets you learn it in two minutes a day, on real tokens, with the outcome hidden until you commit to a guess.

It is built for people who are new to Solana’s long tail: no jargon on the cards, one question per token, and every number explained in a sentence.

## How to use it

1. Open the app and press **Play today’s five**. Everyone gets the same five tokens each day (UTC).
2. Read the card: day-one chart, volume, market cap after 24 hours, how much of the day’s volume came in the first two hours, social links, and whether the creator can still mint or freeze.
3. Answer **It lived** or **It died** (or press L / D).
4. The card is stamped with the real outcome. You see where it traded at day 30, where it trades today, the model’s odds, and the two or three signals that mattered most, each with its base rate.
5. At the end, see all five with their real outcomes, compare your score with the model’s, and share your grid.
6. Optionally, **sign your score on Solana** from your wallet. Today’s board lists every signed score, read straight from the chain.
7. Scroll to **Check your bag**, paste a wallet (or connect Phantom, Solflare or Backpack), and see the survival odds for each pump.fun token you hold that graduated in the last 30 days. No bag? Press **try a recent graduate**.

## How Coingecko API is used

CoinGecko is the only source of market data, in two places.

**Building the dataset** (`scripts/build.mjs`, run daily by a GitHub Action with the hackathon Analyst key):

| Endpoint | Used for |
|---|---|
| `GET /onchain/pools/megafilter?networks=solana&dexes=pumpswap&pool_created_hour_min&pool_created_hour_max&sort=pool_created_at_desc` | Every PumpSwap pool (a pump.fun graduation) created in each 24-hour slice between 35 and 95 days ago. This Analyst-only endpoint is what makes a census possible instead of a survivor-biased sample: dead pools come back too. |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour?before_timestamp=…` | The 24 hourly candles after the pool opened: the whole “day one” |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/day?before_timestamp=…` | Price and volume around day 30: the outcome |
| `GET /onchain/networks/solana/tokens/{address}/info` | Socials, mint and freeze authority |
| `GET /onchain/networks/solana/tokens/multi/{addresses}` | Supply (for market cap) and today’s liquidity |

**In the app** (keyless, through CoinGecko’s public onchain API):

| Endpoint | Used for |
|---|---|
| `GET /networks/solana/tokens/{address}` | “Where is it today?” on every revealed card |
| `GET /networks/solana/tokens/{address}/pools` | Finding the PumpSwap pool and graduation time of a token in your wallet |
| `GET /networks/solana/pools/{pool}/ohlcv/hour` | Reading that token’s day one |
| `GET /networks/solana/tokens/{address}/info` | Its social links |

Every screen that shows CoinGecko data carries “Data by CoinGecko API”.

## How Solana is used

- **The subject is Solana itself.** Every token in the game is an SPL token that graduated from pump.fun’s bonding curve into a PumpSwap pool on Solana mainnet; the charts are that pool’s onchain trades.
- **A daily board with no server.** Signing your score sends one transaction from your own wallet: a Memo instruction with the result (`Day One #4 3/5 🟩🟥🟩🟩🟥`) and a zero-lamport self-transfer that carries the board’s address (`GH6ZYLcfB8r3dxBa8dyLtq6v8cnyfw3j6XB5TBM86Rv7`, which has no keypair) as a read-only account. The board is one `getSignaturesForAddress` call on that address, which returns each transaction’s memo. Anyone can rebuild it from the chain; Day One stores nothing. Cost: the 0.000005 SOL network fee. (`lib/board.js`)
- **Wallets:** connect Phantom, Solflare or Backpack (or paste any address) to check your own bag. Balances come from Jupiter’s index of Solana token accounts.
- **Mint accounts:** for each token in your bag, Day One reads its mint account straight from a Solana RPC (`getAccountInfo`, jsonParsed) and tells you whether the creator can still mint more or freeze your tokens.
- Apart from the optional score memo, nothing is signed and nothing is sent.

## The data and the model

**The cohort.** Every PumpSwap pool CoinGecko indexed with a creation time between 35 and 95 days before the first build: 3,647 pump.fun graduations, dead ones included. The window starts at 35 days so that every token has a full 30 days of history. The daily Action adds each new day as it ages in, so the set grows by roughly 60 tokens a day.

**Alive at day 30** means the token’s main pool still averaged at least $1,000 of volume a day around day 30, and its price was no more than 90% below where it closed its first day. 228 of 3,647 (6.3%) pass.

**What day one says** (share still alive at day 30, from `data/stats.json`):

| Day-one signal | Worst bucket | Best bucket |
|---|---|---|
| Share of day-one volume in the first 2 hours | over 95%: **0.4%** alive (1,381 tokens) | 50% or less: **12.9%** (798) |
| Close after 24h vs. its peak | 5% or less: **0.9%** (1,942) | 30–60%: **20.2%** (297) |
| Hours with no trades | more than 10: **0.6%** (770) | none: **11.6%** (1,720) |
| Market cap after 24h | $10k or less: **0.9%** (2,344) | $100k–$300k: **27.4%** (175) |
| Social links | none: **4.4%** (562) | all three: **16.9%** (295) |

Two numbers worth sitting with: more than half of all graduations (1,942) close their first day 95% below their peak, and 38% do 95% of their first-day volume in the first two hours. Almost none of either group survives.

**The model** is a logistic regression on nine day-one signals (volume, early-volume share, peak, close vs. peak, close vs. open, volume fade, quiet hours, market cap, socials), standardised, with L2. It is evaluated honestly: trained on the oldest 75% of graduations and tested on the newest 25%, which it never saw.

| Held-out test (912 newest tokens) | |
|---|---|
| AUC | **0.80** |
| Survival among the 10% it rates highest | **23%** (vs. 6% base rate) |

Accuracy is not the headline because “everything dies” is already right 94% of the time. What the model does well is ranking: a token it likes is almost four times more likely to survive than average. In the game it is your opponent; in Check your bag it gives the odds.

Everything is in `data/`: `cohort.json` (every token with its 24 hourly candles, features and outcome), `model.json` (weights, scaling and the test metrics) and `stats.json` (the base-rate tables).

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

The GitHub Action in `.github/workflows/build-data.yml` does the same every day with the key stored as a repository secret, and commits `data/`.

## Files

| Path | What it is |
|---|---|
| `index.html`, `styles.css`, `app.js` | The app |
| `lib/dayone.js` | Day-one features, the outcome rule and the model, shared by the app and the build |
| `lib/board.js` | The daily board on Solana: builds the score memo, reads the board |
| `scripts/cohort.mjs` | CoinGecko calls for the dataset |
| `scripts/train.mjs` | Logistic regression, time-split evaluation, base-rate tables |
| `scripts/build.mjs` | Incremental daily build |
| `data/` | `cohort.json`, `model.json`, `stats.json` |
| `test/` | Unit tests |

## Limits

- Day one is noisy. The model is better than guessing and still wrong most of the time; the app says so.
- “Alive” is a rule, not a judgement: at least $1,000 a day of volume around day 30, and not more than 90% below the first-day close.
- Social links and mint authority are read today, not as they were on day one.
- Only pump.fun graduations to PumpSwap are covered.
- Scores on the board are self-reported: the memo says what the player says they scored.

Not financial advice. Data by CoinGecko API.

MIT licence.
