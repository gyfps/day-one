"""Records the demo video and the README screenshots from the live site.

Runs in the GitHub Action `.github/workflows/demo.yml`:
    python scripts/demo.py https://gyfps.github.io/day-one/ <token-mint-for-bag-demo>
Writes docs/demo.mp4 (via ffmpeg) and docs/*.png.
"""
import asyncio
import time, os, shutil, subprocess, sys
from pathlib import Path
from playwright.async_api import async_playwright

SITE = sys.argv[1] if len(sys.argv) > 1 else 'https://gyfps.github.io/day-one/'
BAG = sys.argv[2] if len(sys.argv) > 2 else ''
OUT = Path('docs'); OUT.mkdir(exist_ok=True)
RAW = Path('/tmp/dayone-video'); shutil.rmtree(RAW, ignore_errors=True); RAW.mkdir()

CAPTION_JS = """
(text) => {
  let el = document.getElementById('demo-caption');
  if (!el) {
    el = document.createElement('div'); el.id = 'demo-caption';
    el.style.cssText = 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:99999;max-width:900px;' +
      'background:#1B1530;color:#FBFAFE;font:700 26px/1.3 "Bricolage Grotesque",system-ui,sans-serif;padding:16px 26px;' +
      'border-radius:18px;box-shadow:0 12px 30px rgba(0,0,0,.35);text-align:center;transition:opacity .25s';
    document.body.appendChild(el);
  }
  el.style.opacity = text ? '1' : '0';
  if (text) el.textContent = text;
}
"""

TITLE_JS = """
([big, small]) => {
  let el = document.getElementById('demo-title');
  if (!big) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'demo-title'; document.body.appendChild(el); }
  el.style.cssText = 'position:fixed;inset:0;z-index:100000;background:#EAE6F5;color:#1B1530;display:flex;flex-direction:column;' +
    'align-items:center;justify-content:center;text-align:center;padding:60px;font-family:"Bricolage Grotesque",system-ui,sans-serif';
  el.innerHTML = '<div style="font-weight:800;font-size:72px;line-height:1;letter-spacing:-0.03em;max-width:1000px"></div>' +
    '<div style="margin-top:24px;font-size:28px;color:#5A5274;max-width:900px"></div>';
  el.children[0].textContent = big; el.children[1].textContent = small || '';
  if (big === 'DAY ONE') el.children[0].style.cssText = 'font-weight:800;font-size:88px;line-height:1.05;letter-spacing:.06em;' +
    'border:8px solid #1B1530;border-radius:16px;padding:10px 30px 4px;transform:rotate(-6deg);font-variation-settings:"opsz" 96,"wdth" 75';
  if (big === 'DAY ONE') el.children[1].style.marginTop = '56px';
}
"""


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        ctx = await browser.new_context(viewport={'width': 1280, 'height': 720}, device_scale_factor=1,
                                        record_video_dir=str(RAW), record_video_size={'width': 1280, 'height': 720})
        page = await ctx.new_page()
        t0 = time.monotonic()
        cuts = []

        async def shot(name, sel=None):
            # README screenshots without the video captions on top
            await page.evaluate("document.querySelectorAll('#demo-caption,#demo-title').forEach(e => e.style.visibility = 'hidden')")
            if sel:
                # The sticky header would sit on top of an element screenshot.
                await page.evaluate("document.querySelector('.top').style.position = 'static'")
                await page.locator(sel).first.screenshot(path=str(OUT / name))
                await page.evaluate("document.querySelector('.top').style.position = ''")
            else:
                await page.screenshot(path=str(OUT / name))
            await page.evaluate("document.querySelectorAll('#demo-caption,#demo-title').forEach(e => e.style.visibility = '')")
        cap = lambda t: page.evaluate(CAPTION_JS, t)
        title = lambda a, b='': page.evaluate(TITLE_JS, [a, b])
        wait = page.wait_for_timeout

        await page.goto(SITE, wait_until='networkidle')
        await page.evaluate("localStorage.clear()")
        await page.reload(wait_until='networkidle')
        await wait(1500)

        await title('94% of pump.fun graduations are dead 30 days later.', 'Most people learn that by losing money. Day One teaches it in two minutes a day.')
        await wait(5000)
        await title('')
        await cap('Day One: a daily game on real Solana tokens, built on CoinGecko onchain data')
        await wait(4500)
        await shot('home.png')
        await cap('Five tokens a day, shown exactly as they looked in their first 24 hours')
        await wait(4000)

        await page.click('#start'); await wait(800)
        await page.evaluate("document.querySelector('#card').scrollIntoView({block:'start'})")
        await cap('The day-one chart: price against the opening price, and volume every hour')
        await page.hover('#c-chart'); await wait(4500)
        await cap('Volume, market cap, how much traded in the first two hours, socials, mint and freeze authority')
        await page.evaluate("window.scrollBy(0, 260)"); await wait(4500)
        await shot('card.png', '#card')
        await cap('Your call: did it live?')
        await wait(2500)

        answers = ['#say-died', '#say-lived', '#say-died', '#say-died', '#say-lived']
        for i, sel in enumerate(answers):
            await page.click(sel); await wait(900)
            if i == 0:
                await cap('Stamped with the real outcome, from CoinGecko’s day-30 candles')
                await page.evaluate("document.querySelector('#reveal').scrollIntoView({block:'center'})")
                await wait(4000)
                await cap('Where it trades today, live from CoinGecko, and what the data says about tokens like it')
                await page.evaluate("document.querySelector('.why').scrollIntoView({block:'center'})")
                await wait(5500)
                await shot('reveal.png', '#card')
            else:
                await cap(['', 'Each answer teaches one base rate', '', 'Real outcomes, read from CoinGecko’s day-30 candles'][i - 1] or None)
                await wait(2600)
            await page.click('#next'); await wait(900)
            if i < 4:
                await page.evaluate("document.querySelector('#card').scrollIntoView({block:'start'})"); await wait(1600)

        await cap('Your five, the real outcomes, and how you did against the model')
        await wait(5000)
        await page.evaluate("document.querySelector('#chain').scrollIntoView({block:'center'})")
        await cap('Sign your score from your wallet: one memo on Solana')
        await wait(4500)
        await cap('The daily board is read straight from Solana. No server, no database.')
        await wait(4500)
        await shot('done.png', '#done')

        await page.evaluate("document.querySelector('#fresh').scrollIntoView({block:'start'})")
        await cap('Yesterday’s graduates: every token that just finished its first day, scored')
        await wait(5000)
        await cap('Refreshed every hour from the CoinGecko API. Most look like the ones that died.')
        await page.evaluate("window.scrollBy(0, 220)"); await wait(4500)
        await shot('fresh.png', '#fresh')

        if BAG:
            await page.evaluate("document.querySelector('#bag').scrollIntoView({block:'start'})")
            await cap('Check your bag: paste a wallet or a token, or connect Phantom')
            await wait(3000)
            if BAG == 'example':
                await page.click('#bag-example')
            else:
                await page.fill('#bag-addr', BAG); await wait(600)
                await page.click('#bag-go')
            await cap('Day One reads its first day and reads its mint account on Solana')
            t_click = time.monotonic() - t0
            try:
                await page.wait_for_selector('.bag-item', timeout=90000)
            except Exception:
                pass
            t_done = time.monotonic() - t0
            if t_done - t_click > 4:  # cut the wait for rate-limited API calls out of the video
                cuts.append((t_click + 2.5, t_done - 0.5))
            await wait(2500)
            await cap('Survival odds from tokens that looked the same, with the reasons')
            await page.evaluate("document.querySelector('#bag-list').scrollIntoView({block:'center'})")
            await wait(5500)
            await shot('bag.png', '#bag')

        await page.evaluate("document.querySelector('#data').scrollIntoView({block:'start'})")
        await cap('Thousands of graduations, dead ones included, sampled with the megafilter endpoint')
        await wait(5000)
        await page.evaluate("document.querySelector('#rates').scrollIntoView({block:'start'})")
        await cap('Which day-one signals actually predict survival')
        await wait(4000)
        await shot('data.png', '#rates')
        await page.evaluate("document.querySelector('.method').scrollIntoView({block:'start'})")
        await cap('Tested on tokens it never saw: the more it likes a token, the more often it survived')
        await wait(5000)
        await shot('method.png', '.method')
        await cap(None)
        await title('DAY ONE', 'Play it at gyfps.github.io/day-one. Data provided by CoinGecko. Built on Solana.')
        await wait(4500)

        video = page.video
        await ctx.close()

        # Share image and phone screenshots, without captions.
        og = await browser.new_page(viewport={'width': 1200, 'height': 630})
        await og.goto(SITE, wait_until='networkidle'); await og.wait_for_timeout(2500)
        await og.evaluate("document.querySelector('.top').style.display='none'; document.querySelector('#intro').style.minHeight='630px'")
        await og.screenshot(path=str(OUT / 'og.png')); await og.close()
        phone = await browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        m = await phone.new_page()
        await m.goto(SITE, wait_until='networkidle'); await m.wait_for_timeout(2500)
        await m.screenshot(path=str(OUT / 'phone-home.png'))
        await m.click('#start'); await m.wait_for_timeout(1200)
        await m.screenshot(path=str(OUT / 'phone-card.png'))
        await m.click('#say-died'); await m.wait_for_timeout(2500)
        await m.evaluate("document.querySelector('#reveal').scrollIntoView({block:'end'})"); await m.wait_for_timeout(800)
        await m.screenshot(path=str(OUT / 'phone-reveal.png'))
        await phone.close(); await browser.close()
        src = await video.path()
    vf = ['-vf', "select='not(" + '+'.join(f'between(t,{a:.2f},{b:.2f})' for a, b in cuts) + ")',setpts=N/FRAME_RATE/TB"] if cuts else []
    print('cuts', cuts)
    subprocess.run(['ffmpeg', '-y', '-i', src, *vf, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
                    '-movflags', '+faststart', str(OUT / 'demo.mp4')], check=True)
    print('wrote', OUT / 'demo.mp4')
    # The three phone screenshots side by side, for the README.
    pad = 'pad=iw+40:ih:20:0:color=0xEAE6F5'
    subprocess.run(['ffmpeg', '-y', *sum([['-i', str(OUT / f'phone-{n}.png')] for n in ('home', 'card', 'reveal')], []),
                    '-filter_complex', f'[0]{pad}[a];[1]{pad}[b];[2]{pad}[c];[a][b][c]hstack=3,scale=1200:-1', str(OUT / 'phone.png')], check=True)

asyncio.run(main())
