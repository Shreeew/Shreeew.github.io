# Shreeew.github.io

My portfolio site: **https://sanderbraastad.no** (also https://shreeew.github.io, which redirects)

The site is plain HTML/CSS/JS with no build step, so it can be edited straight from the iPad on github.com or in Codespaces.

## How projects end up on the site

| Source | How | File |
|---|---|---|
| **Weekly projects / own repos** | Add the GitHub topic `portfolio` to the repo (the gear icon next to "About"). Other topics become tags and drive the filters (`ml`, `research`, `llm`, `app`, `web`, `mlops` ...). The repo description becomes the text, and the "Website" field becomes the demo button. | `data/repos.json` (auto) |
| **Daily builds** | Fetched from `index.json` in [daily-builds](https://github.com/Shreeew/daily-builds), but **only the builds whose slug is listed in `data/approved.json`** are published. Everything else stays private and lives on the logged-in test site (lab.sanderbraastad.no). | `data/approved.json` (by hand), `data/daily.json` (auto) |
| **Featured** | Edited by hand, always shown first. Good for the master's thesis or projects that aren't their own repos. | `data/featured.json` |
| **About me** | Name, intro and links. | `data/profile.json` |

GitHub Actions (`.github/workflows/deploy.yml`) fetches the data and publishes the site on every push, every 6 hours, and when you press "Run workflow".

## Current state: simple front page with apps
The public site is a simple front page (`index.html`) with one tile per published app, and a log-in link to the lab. Published apps:

| App | Public path | Lab path | Logo |
|---|---|---|---|
| Ølkompass | `/olkompass/` | `lab.sanderbraastad.no/olkompass/` | `logos/olkompass.svg` |
| Colorblind | `/colorblind/` | `lab.sanderbraastad.no/colorblind/` | `logos/colorblind.svg` |
| Rune Seal | `/runeseal/` | `lab.sanderbraastad.no/runeseal/` | `logos/runeseal.svg` |
| Birdsong | `/birdsong/` | `lab.sanderbraastad.no/birdsong/` | `logos/birdsong.svg` |
| Daily Round | `/golf/` | `lab.sanderbraastad.no/golf/` | `logos/golf.svg` |

The old Norwegian paths (`/fargeblindspill/`, `/fuglesang/`, `/runesegl/`) are tiny redirect pages that forward to the new paths, keeping the query string and `#hash`, so links that were shared earlier still work.

### Publishing a new version of an app
Apps are developed in the private lab repo (daily-builds-public). To publish the current lab version:

```bash
python scripts/publish_app.py olkompass colorblind runeseal birdsong golf --source ../daily-builds-public
```

This copies only the served files (no tests, scripts or READMEs). Commit and push, and the site is rebuilt.
Remember to add `cp -r <folder>` in `deploy.yml` and a tile in `index.html` for a new app.

The full portfolio is kept in `portfolio.html`, `assets/` and `data/`, but is not published.

## Public vs. private
The site only shows what has been approved: repos with the `portfolio` topic, entries in `featured.json` and daily builds listed in `approved.json`. Work in progress and private apps live on **lab.sanderbraastad.no**, which sits behind Cloudflare Access (sign in with email and a one-time code). The "log in" link in the footer goes there.

## Setup (once)
1. The repo must be **public** (GitHub Pages is free only for public repos).
2. Settings → Pages → Source: **GitHub Actions**.
3. Actions → "Build and publish the portfolio" → Run workflow.
4. Custom domain: Settings → Pages → Custom domain: `sanderbraastad.no`, and tick Enforce HTTPS once the certificate is ready. DNS at the registrar: A records for `@` to 185.199.108.153, 185.199.109.153, 185.199.110.153 and 185.199.111.153, and a CNAME for `www` to `shreeew.github.io`. When Pages is published with GitHub Actions, the Settings value is what counts. The `CNAME` file is included for completeness.

## Run locally
```bash
python scripts/fetch_data.py     # optional: refresh data/
python -m http.server 8000       # open http://localhost:8000
```
