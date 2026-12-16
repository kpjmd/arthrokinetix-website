"""Export the nine v2.0 artworks (Series 0) as SVG + JSON pairs.

Reads a LOCAL restore of the production dump, never production itself, so
nothing on the live site is written to. Refuses to overwrite existing files.

For each artwork it writes:
    AKX-2025-MMDD-XXXX.svg          canonical: the SVG as the live site drew it
                                    (captured from the browser), cleaned so it
                                    renders outside a browser
    AKX-2025-MMDD-XXXX.backend.svg  reference: the stored backend svg_string, or
                                    one generated offline by svg_generator.py from
                                    the artwork's stored visual_elements
    AKX-2025-MMDD-XXXX.json         legacy ID, article title, dates, subspecialty
                                    and the v2.0 emotional signature

The site's renderer used Math.random, so the browser SVG is one capture of an
image that changed on every page load.

Usage (from the repo root):
    backend/venv/bin/python backend/export_legacy_art.py BROWSER_SVG_DIR [OUTPUT_DIR] [MONGO_URI]
Defaults: the vault's "40 Art/_legacy" and mongodb://127.0.0.1:27018
"""

import hashlib
import json
import re
import sys
from datetime import date
from pathlib import Path

from pymongo import MongoClient

from svg_generator import ArthrokinetixSVGGenerator

DEFAULT_OUTPUT = Path("/Users/kpj/Arthrokinetix/40 Art/_legacy")
DEFAULT_URI = "mongodb://127.0.0.1:27018"
EXPECTED_COUNT = 9

SUBSPECIALTY_SLUGS = {
    "shoulderElbow": "shoulder-elbow",
    "sportsMedicine": "sports-medicine",
    "footAnkle": "foot-ankle",
    "handUpperExtremity": "hand-upper-extremity",
    "jointReplacement": "joint-replacement",
    "trauma": "trauma",
    "spine": "spine",
}


def backend_svg(artwork):
    """The stored SVG, or one generated offline exactly as the server would."""
    stored = artwork.get("svg_data", {}).get("svg_string")
    if stored:
        return stored, "stored"

    # Same steps as server.py generate_artwork_svg, minus the database write
    params = dict(artwork.get("algorithm_parameters", {}))
    metadata = dict(artwork.get("metadata", {}))
    comprehensive = params.get("comprehensive_metadata", {})
    if comprehensive:
        metadata["comprehensive_metadata"] = comprehensive
        if "subspecialty_analysis" in comprehensive:
            metadata["subspecialty"] = comprehensive["subspecialty_analysis"].get("primary_subspecialty", "unknown")
        if "generation_parameters" in comprehensive:
            gen = comprehensive["generation_parameters"]
            metadata["signature_id"] = gen.get("signature_id", gen.get("subspecialty_input", "Unknown"))
    metadata.setdefault("subspecialty", artwork.get("subspecialty", "General"))
    params.setdefault("subspecialty", artwork.get("subspecialty", metadata.get("subspecialty", "General")))
    # Pin the timestamp so the output doesn't depend on when this runs
    metadata.setdefault("processing_timestamp", params.get("processing_timestamp") or str(artwork.get("created_date")))

    svg = ArthrokinetixSVGGenerator().generate_svg(params.get("visual_elements", []), metadata, params)
    return svg, "generated-offline"


BROWSER_CLEANUPS = [
    'width/height "100%" set to 500 (the viewBox size)',
    "CSS transforms left by the animation library written as SVG transform attributes, at their captured positions",
    "CSS class attributes removed",
]


def _style_to_transform(match):
    tag = match.group(0)
    style = re.search(r' style="([^"]*)"', tag).group(1)
    move = re.search(r"transform: translateX\(([-\d.e]+)px\) translateY\(([-\d.e]+)px\)", style)
    scale = re.search(r"transform: scale\(([-\d.e]+)\); transform-origin: ([-\d.e]+)px ([-\d.e]+)px", style)
    if move:
        transform = f"translate({move.group(1)} {move.group(2)})"
    elif scale:
        s, ox, oy = scale.groups()
        transform = f"translate({ox} {oy}) scale({s}) translate({-float(ox)} {-float(oy)})"
    else:
        raise ValueError(f"Unexpected style: {style}")
    tag = re.sub(r' (style|transform-origin)="[^"]*"', "", tag)
    return tag.replace(" ", f' transform="{transform}" ', 1)


def clean_browser_svg(svg):
    """Make the captured SVG render the same outside a browser."""
    if 'viewBox="0 0 500 500"' not in svg[:400]:
        raise ValueError("Expected a 500 x 500 viewBox")
    svg = svg.replace('width="100%" height="100%"', 'width="500" height="500"', 1)
    svg = re.sub(r' class="[^"]*"', "", svg)
    svg = re.sub(r'<[a-zA-Z]+\b[^>]* style="[^"]*"[^>]*>', _style_to_transform, svg)
    if re.search(r"<script|<foreignObject|\son[a-z]+=|href=", svg, re.I):
        raise ValueError("Unexpected script, foreignObject, event handler or link")
    return svg


def file_info(name, svg, source):
    data = svg.encode("utf-8")
    return {"file": name, "source": source, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


def describe(artwork, article, browser_svg, backend, backend_source, legacy_id, captured):
    params = artwork.get("algorithm_parameters", {})
    raw_sub = artwork.get("subspecialty", "")
    return {
        "id": legacy_id,
        "series": "0",
        "title": artwork.get("title", ""),
        "date": artwork["created_date"].date().isoformat(),
        "artworkId": artwork["id"],
        "article": {
            "id": artwork.get("article_id", ""),
            "title": (article or {}).get("title", ""),
            "publishedDate": str((article or {}).get("published_date", "")),
        },
        "subspecialty": SUBSPECIALTY_SLUGS.get(raw_sub, raw_sub),
        "subspecialtyRaw": raw_sub,
        "algorithmVersion": params.get("algorithm_version") or artwork.get("metadata", {}).get("algorithm_version", ""),
        "emotionalSignature": {
            "dominantEmotion": artwork.get("dominant_emotion") or params.get("dominant_emotion", ""),
            "emotionalMix": params.get("emotional_mix", {}),
            "emotionalJourney": params.get("emotional_journey", {}),
            "evidenceStrength": params.get("evidence_strength"),
            "technicalDensity": params.get("technical_density"),
            "rarityScore": artwork.get("metadata", {}).get("rarity_score"),
        },
        "svg": {
            **file_info(f"{legacy_id}.svg", browser_svg, "browser"),
            "captured": captured,
            "note": "The site's renderer was randomised per page load; this is one capture of the live page.",
            "cleanups": BROWSER_CLEANUPS,
        },
        "backendSvg": file_info(f"{legacy_id}.backend.svg", backend, backend_source),
    }


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    browser_dir = Path(sys.argv[1])
    output = Path(sys.argv[2]) if len(sys.argv) > 2 else DEFAULT_OUTPUT
    uri = sys.argv[3] if len(sys.argv) > 3 else DEFAULT_URI
    if "mongodb.net" in uri:
        sys.exit("Refusing to read production; point this at a local restore")
    if not output.is_dir():
        sys.exit(f"Folder not found: {output}")

    db = MongoClient(uri, serverSelectionTimeoutMS=5000)["arthrokinetix"]
    artworks = list(db.artworks.find().sort("created_date", 1))
    if len(artworks) != EXPECTED_COUNT:
        sys.exit(f"Expected {EXPECTED_COUNT} artworks, found {len(artworks)}; nothing written")

    # Check every input and target first, so a problem writes nothing at all
    ids = [a["metadata"]["signature_id"] for a in artworks]
    missing = [i for i in ids if not (browser_dir / f"{i}.svg").is_file()]
    if missing:
        sys.exit(f"Browser SVG missing, nothing written: {', '.join(missing)}")
    names = [f"{i}{ext}" for i in ids for ext in (".svg", ".backend.svg", ".json")]
    clashes = [n for n in names if (output / n).exists()]
    if clashes:
        sys.exit(f"Already exists, nothing written: {', '.join(clashes)}")

    prepared = []
    for artwork, legacy_id in zip(artworks, ids):
        source_file = browser_dir / f"{legacy_id}.svg"
        browser = clean_browser_svg(source_file.read_text(encoding="utf-8"))
        captured = date.fromtimestamp(source_file.stat().st_mtime).isoformat()
        backend, backend_source = backend_svg(artwork)
        article = db.articles.find_one({"id": artwork.get("article_id")})
        record = describe(artwork, article, browser, backend, backend_source, legacy_id, captured)
        prepared.append((legacy_id, browser, backend, record))

    for legacy_id, browser, backend, record in prepared:
        with open(output / f"{legacy_id}.svg", "x", encoding="utf-8") as f:
            f.write(browser)
        with open(output / f"{legacy_id}.backend.svg", "x", encoding="utf-8") as f:
            f.write(backend)
        with open(output / f"{legacy_id}.json", "x", encoding="utf-8") as f:
            json.dump(record, f, indent=2, ensure_ascii=False)
            f.write("\n")
        print(f"{legacy_id}  {record['subspecialty']:15} backend={record['backendSvg']['source']:17} {record['article']['title']}")


if __name__ == "__main__":
    main()
