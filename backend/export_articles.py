"""Export all published articles to articles.json in the Obsidian vault.

Reads the live site's public API (which serves the production MongoDB), so no
database password is needed. Refuses to overwrite an existing file.

Usage (from the repo root):
    backend/venv/bin/python backend/export_articles.py
"""

import json
import sys
from pathlib import Path
from urllib.request import Request, urlopen

API_URL = "https://api.arthrokinetix.com/api/articles"
OUTPUT_PATH = Path("/Users/kpj/Downloads/Arthrokinetix/Arthrokinetix/00 Inbox/articles.json")


def get_json(url):
    request = Request(url, headers={"User-Agent": "article-export"})
    with urlopen(request, timeout=60) as response:
        return json.load(response)


def main():
    if OUTPUT_PATH.exists():
        sys.exit(f"{OUTPUT_PATH} already exists; move or rename it first")
    if not OUTPUT_PATH.parent.is_dir():
        sys.exit(f"Folder not found: {OUTPUT_PATH.parent}")

    listing = get_json(f"{API_URL}?limit=100")
    total = listing["pagination"]["total"]
    if not total or len(listing["articles"]) != total:
        sys.exit(f"Got {len(listing['articles'])} of {total} articles; nothing written")

    # The list omits article text, so fetch each article in full
    articles = [get_json(f"{API_URL}/{item['id']}") for item in listing["articles"]]
    articles.sort(key=lambda a: a["published_date"])

    with open(OUTPUT_PATH, "x", encoding="utf-8") as f:
        json.dump(articles, f, indent=2, ensure_ascii=False)

    print(f"Exported {len(articles)} articles to {OUTPUT_PATH}")
    for a in articles:
        print(
            f"- {a['published_date'][:10]} {a['title']} "
            f"(text: {len(a.get('content') or '')}, html: {len(a.get('html_content') or '')})"
        )


if __name__ == "__main__":
    main()
