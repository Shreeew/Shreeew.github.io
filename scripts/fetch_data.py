"""Fetches project data for the portfolio site. Run by GitHub Actions before deploy.

- data/repos.json: the user's public repos that have the GitHub topic "portfolio".
- data/daily.json: index.json from the daily-builds repo, limited to the builds
  listed in data/approved.json. Nothing is published unless it is approved there.

Standard library only, so it runs without installing anything. If something fails,
the previous file is kept, so the site is never empty.
"""
from __future__ import annotations

import json
import os
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
USER = os.environ.get("GH_USER", "Shreeew")
DAILY_REPO = os.environ.get("DAILY_REPO", "daily-builds")
TOPIC = os.environ.get("PORTFOLIO_TOPIC", "portfolio")


def fetch(url: str):
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "portfolio-builder"}
    token = os.environ.get("GITHUB_TOKEN")
    if token and "api.github.com" in url:
        headers["Authorization"] = f"Bearer {token}"
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))


def repos() -> list[dict]:
    all_repos, page = [], 1
    while True:
        batch = fetch(
            f"https://api.github.com/users/{USER}/repos?per_page=100&page={page}&sort=pushed"
        )
        all_repos += batch
        if len(batch) < 100:
            break
        page += 1
    out = []
    for r in all_repos:
        if r.get("fork") or r.get("archived") or TOPIC not in r.get("topics", []):
            continue
        out.append(
            {
                "title": r["name"],
                "repo": r["name"],
                "description": r.get("description") or "",
                "url": r["html_url"],
                "demo": r.get("homepage") or "",
                "tags": [t for t in r.get("topics", []) if t != TOPIC],
                "language": r.get("language") or "",
                "stars": r.get("stargazers_count", 0),
                "pushed_at": r.get("pushed_at", ""),
            }
        )
    return out


def approved_daily() -> set[str]:
    try:
        return set(json.loads((DATA / "approved.json").read_text(encoding="utf-8")).get("daily", []))
    except (OSError, ValueError):
        return set()  # no list means nothing is approved


def daily() -> list[dict]:
    url = f"https://raw.githubusercontent.com/{USER}/{DAILY_REPO}/main/index.json"
    approved = approved_daily()
    data = [d for d in fetch(url) if d.get("slug") in approved]
    for d in data:
        d["url"] = f"https://github.com/{USER}/{DAILY_REPO}/tree/main/{d['path']}"
    return data


def write(name: str, func) -> None:
    try:
        data = func()
    except Exception as e:  # network, 404 (private repo), rate limit ...
        print(f"Warning: could not fetch {name}: {e}. Keeping the previous version.", file=sys.stderr)
        return
    (DATA / name).write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{name}: {len(data)} entries")


if __name__ == "__main__":
    write("repos.json", repos)
    write("daily.json", daily)
