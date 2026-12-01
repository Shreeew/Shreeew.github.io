"""Henter prosjektdata til porteføljesiden. Kjøres av GitHub Actions før deploy.

- data/repos.json: offentlige repoer til brukeren som har GitHub-topic "portfolio".
- data/daily.json: index.json fra daily-builds-repoet.

Bare standardbiblioteket, slik at det kjører uten installasjon. Hvis noe feiler,
beholdes forrige fil, slik at siden aldri blir tom.
"""
from __future__ import annotations

import json
import os
import sys
import urllib.request
from pathlib import Path

ROT = Path(__file__).resolve().parent.parent
DATA = ROT / "data"
BRUKER = os.environ.get("GH_USER", "Shreeew")
DAILY_REPO = os.environ.get("DAILY_REPO", "daily-builds")
TOPIC = os.environ.get("PORTFOLIO_TOPIC", "portfolio")


def hent(url: str):
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "portfolio-builder"}
    token = os.environ.get("GITHUB_TOKEN")
    if token and "api.github.com" in url:
        headers["Authorization"] = f"Bearer {token}"
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))


def repos() -> list[dict]:
    alle, side = [], 1
    while True:
        batch = hent(
            f"https://api.github.com/users/{BRUKER}/repos?per_page=100&page={side}&sort=pushed"
        )
        alle += batch
        if len(batch) < 100:
            break
        side += 1
    ut = []
    for r in alle:
        if r.get("fork") or r.get("archived") or TOPIC not in r.get("topics", []):
            continue
        ut.append(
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
    return ut


def daily() -> list[dict]:
    url = f"https://raw.githubusercontent.com/{BRUKER}/{DAILY_REPO}/main/index.json"
    data = hent(url)
    for d in data:
        d["url"] = f"https://github.com/{BRUKER}/{DAILY_REPO}/tree/main/{d['path']}"
    return data


def skriv(navn: str, funksjon) -> None:
    try:
        data = funksjon()
    except Exception as e:  # nettverk, 404 (privat repo), rate limit ...
        print(f"Advarsel: kunne ikke hente {navn}: {e}. Beholder forrige versjon.", file=sys.stderr)
        return
    (DATA / navn).write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{navn}: {len(data)} oppføringer")


if __name__ == "__main__":
    skriv("repos.json", repos)
    skriv("daily.json", daily)
