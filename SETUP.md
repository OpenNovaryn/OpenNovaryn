# OpenNovaryn profile maintenance

The public profile is rendered from the README in the same-name repository,
[OpenNovaryn/OpenNovaryn](https://github.com/OpenNovaryn/OpenNovaryn).
The source is built on the supplied OpenNovaryn Profile kit, with original
Crimson Cyberpunk SVGs and an abstract studio mark instead of a face.

- Edit brand copy, focus, toolkit and repository links in [profile/config.json](profile/config.json).
- With Node.js 22+, run **node profile/render.mjs** and open **preview.html**.
- Run **python tests/check_cards.py** to validate paired light/dark SVGs, README
  wiring, accessibility markup and self-contained assets.
- Optional browser checks: install Playwright for Python and its Chromium, then
  run **python tests/browser_smoke.py**. Set **PROFILE_CHROMIUM** to use a local
  Chromium-compatible executable; pass **--live** to test both GitHub pages.
- Refresh public data by running **Profile cards** in the repository's Actions
  tab. The workflow also runs daily (01:17 UTC / 08:17 Vietnam time), subject
  to GitHub scheduling and inactivity rules. It uses the repository workflow
  token, not a user token or any paid service.

The cards never substitute fake figures. A fresh local checkout without
a data cache can preview its design with explicitly unavailable statistics.
If a scheduled fetch cannot validate GitHub's response, it does not publish
a new snapshot. Displayed repository counts, stars and language sizes refer to
public, owned, non-fork repositories. Contribution cards use the data visible
through GitHub, not private repository names or contents. Windows and Linux
development do not require npm dependencies.

SVG cards load as images, rely on no remote fonts/images/scripts, and show
their finished appearance for readers who request reduced motion.
Design reference: [Trinh Hao Tech](https://share.trinhhao.tech/tai-nguyen/github-profile-readme).
No reference artwork or portrait is included.
