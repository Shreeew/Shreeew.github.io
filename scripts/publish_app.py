"""Copies a tested app from the private lab repo into this public site.

The lab (lab.sanderbraastad.no, repo daily-builds-public) is where apps are
developed. Publishing means copying the current version here, so the public
site only changes when I decide to.

Usage:
    python scripts/publish_app.py olkompass fargeblind:fargeblindspill --source ../daily-builds-public

An argument "lab_name:public_name" publishes the app under another path,
e.g. lab/fargeblind -> sanderbraastad.no/fargeblindspill.

Only files that are served are copied: tests, scripts, READMEs and package
files are left out (the same list as .assetsignore in the lab repo).
"""
from __future__ import annotations

import argparse
import fnmatch
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SKIP_DIRS = {"tests", "test", "scripts", "node_modules", ".wrangler"}
SKIP_FILES = ["README.md", "package.json", "*.py"]


def wanted(path: Path, app_dir: Path) -> bool:
    rel = path.relative_to(app_dir)
    if any(part in SKIP_DIRS for part in rel.parts[:-1]):
        return False
    return not any(fnmatch.fnmatch(rel.name, pattern) for pattern in SKIP_FILES)


def publish(spec: str, source: Path) -> None:
    app, _, public_name = spec.partition(":")
    app_dir = source / app
    if not (app_dir / "index.html").is_file():
        raise SystemExit(f"{app_dir} has no index.html")
    target = ROOT / (public_name or app)
    if target.exists():
        shutil.rmtree(target)
    files = [p for p in app_dir.rglob("*") if p.is_file() and wanted(p, app_dir)]
    for p in files:
        dest = target / p.relative_to(app_dir)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(p, dest)
    print(f"Published {app}: {len(files)} files -> {target.relative_to(ROOT)}/")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("apps", nargs="+", help="app folders in the lab repo, optionally lab_name:public_name")
    parser.add_argument("--source", type=Path, default=ROOT.parent / "daily-builds-public")
    args = parser.parse_args()
    for app in args.apps:
        publish(app, args.source.resolve())
