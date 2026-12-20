"""Optional real browser checks: python tests/browser_smoke.py [--live]."""
import os
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright
from check_cards import CARDS, MODES, OUT, ROOT

LIVE = "--live" in sys.argv

def local_checks(browser):
    preview = browser.new_page(viewport={"width": 390, "height": 844}, reduced_motion="reduce")
    preview.goto((ROOT / "preview.html").as_uri(), wait_until="networkidle")
    assert preview.locator("img").count() == len(CARDS)
    assert preview.locator("img").evaluate_all("imgs => imgs.every(i => i.complete && i.naturalWidth > 0)")
    assert preview.evaluate("document.documentElement.scrollWidth <= innerWidth")
    for mode in MODES:
        preview.emulate_media(color_scheme=mode)
        preview.wait_for_function("mode => [...document.images].every(i => i.complete && i.currentSrc.endsWith(`-${mode}.svg`))", arg=mode)
    capture = os.getenv("PROFILE_CAPTURE")
    if capture:
        folder = Path(capture)
        folder.mkdir(parents=True, exist_ok=True)
        for mode in MODES:
            preview.emulate_media(color_scheme=mode)
            preview.wait_for_function("mode => [...document.images].every(i => i.complete && i.currentSrc.endsWith(`-${mode}.svg`))", arg=mode)
            preview.screenshot(path=folder / f"profile-mobile-{mode}.png", full_page=True)
    preview.close()
    results = set()
    for mode in MODES:
        page = browser.new_page(viewport={"width": 1080, "height": 620}, color_scheme=mode)
        for card in CARDS:
            page.emulate_media(reduced_motion="no-preference")
            response = page.goto((OUT / f"{card}-{mode}.svg").as_uri())
            assert response is None or response.ok
            assert page.locator("svg").count() == 1 and not page.locator("parsererror").count()
            active = page.evaluate("document.getAnimations().length")
            if active:
                changed = page.evaluate("""async () => {
                  const animations = document.getAnimations();
                  const frame = () => animations.map(a => a.currentTime);
                  const a = frame(); await new Promise(resolve => requestAnimationFrame(resolve));
                  await new Promise(resolve => requestAnimationFrame(resolve));
                  return frame().some((v,i) => typeof v === 'number' && v > a[i]);
                }""")
                assert changed, f"Animation clock did not advance: {card}/{mode}"
                results.add((card, mode))
            page.emulate_media(reduced_motion="reduce")
            page.evaluate("new Promise(resolve => requestAnimationFrame(resolve))")
            assert page.evaluate("document.getAnimations().length") == 0, (card, mode)
        page.close()
    always = {"header", "about", "stack", "footer"}
    if "--expect-data" in sys.argv:
        always.update({"stats", "languages", "streak"})
    for card in always:
        assert all((card, mode) in results for mode in MODES), f"Missing motion in {card}"
    print(f"Local: {len(CARDS)*2} valid SVGs; {len(results)} animated variants; reduced-motion and 390px layout passed.")

def live_checks(browser):
    for mode in MODES:
        page = browser.new_page(viewport={"width": 1280, "height": 900}, color_scheme=mode)
        for url in ("https://github.com/OpenNovaryn", "https://github.com/OpenNovaryn/OpenNovaryn"):
            response = page.goto(url, wait_until="domcontentloaded")
            assert response and response.ok, url
            section = page.locator("picture").filter(has=page.locator('img[alt*="Novaryn" i]'))
            hero = section.filter(has=page.locator('source[srcset*="header-"]')).first.locator("img")
            hero.wait_for()
            page.wait_for_function("""({mode,count}) => {
                const pics = [...document.querySelectorAll('picture')].filter(p =>
                  [...p.querySelectorAll('source')].some(s => s.getAttribute('srcset')?.includes('profile/cards/')));
                return pics.length === count && pics.every(p => {
                  const i = p.querySelector('img');
                  i.loading = 'eager';
                  return i.complete && i.naturalWidth > 0 && i.currentSrc.includes('-' + mode + '.svg');
                });
            }""", arg={"mode":mode,"count":len(CARDS)}, timeout=25000)
            if url == "https://github.com/OpenNovaryn":
                hero.evaluate("i => i.scrollIntoView({block: 'center', behavior: 'instant'})")
                clip = hero.evaluate("""i => {
                    const {x,y,width,height} = i.getBoundingClientRect();
                    return {x:x+scrollX, y:y+scrollY, width, height};
                }""")
                assert clip["height"] > 0
                baseline = page.screenshot(clip=clip, animations='allow')
                # A frame can land in the deliberately static hold phase.
                for _ in range(16):
                    page.wait_for_timeout(930)
                    if page.screenshot(clip=clip, animations='allow') != baseline:
                        break
                else:
                    raise AssertionError(f"GitHub embedded hero raster did not change: {mode}")
            if url == "https://github.com/OpenNovaryn":
                # Inspect each asset from GitHub as an SVG document, not only local copies.
                sources = page.locator('picture:has(source[srcset*="profile/cards/"]) img').evaluate_all(
                    "imgs => imgs.map(i => i.currentSrc)"
                )
                print(f"Live {mode}: profile hero motion confirmed; checking hosted SVGs.")
                remote = browser.new_page(color_scheme=mode)
                for src in sources:
                    remote.emulate_media(reduced_motion="no-preference")
                    asset = remote.goto(src, wait_until="domcontentloaded", timeout=10000)
                    assert asset and asset.ok and remote.locator("svg").count() == 1, src
                    assert remote.evaluate("document.getAnimations().length") > 0, src
                    remote.emulate_media(reduced_motion="reduce")
                    remote.wait_for_function("document.getAnimations().length === 0", polling=100, timeout=3000)
                remote.close()
                print(f"Live {mode}: all {len(sources)} served animations respect reduced motion.")
            print(f"Live {mode}: {len(CARDS)} GitHub picture assets render: {url}")
        page.close()

with sync_playwright() as p:
    binary = os.getenv("PROFILE_CHROMIUM")
    browser = p.chromium.launch(**({"executable_path": binary} if binary else {}))
    (live_checks if LIVE else local_checks)(browser)
    browser.close()
