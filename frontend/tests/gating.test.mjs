// Run with: npm test (from frontend/ or the repo root)
//
// 1. The sync copies only approved + public pieces whose issue URL is set, and
//    only whitelisted fields; it never reads _drafts.
// 2. The sync refuses malformed JSON and unsafe SVG, and then changes nothing.
// 3. The build fails on malformed JSON or a non-public piece in the content folder.
//
// Uses throwaway copies of the vault and the site, so the real ones are untouched.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SYNC = path.join(SITE, "scripts/sync-from-vault.mjs");
const FIXTURE = path.join(SITE, "tests/fixtures");
const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `akx-${name}-`));

// A fake vault: one piece per gating case, plus Series 0 from the fixtures
function makeVault() {
  const vault = tmp("vault");
  fs.cpSync(path.join(FIXTURE, "_legacy"), path.join(vault, "_legacy"), { recursive: true });
  const base = JSON.parse(fs.readFileSync(path.join(FIXTURE, "piece.json"), "utf8"));
  const cases = {
    "AKX-2026-0101-0001": { status: "approved", public: true, issue: { ...base.issue, url: "https://read.arthrokinetix.com/p/test" } },
    "AKX-2026-0101-0002": { status: "approved", public: false, issue: { ...base.issue, url: "https://read.arthrokinetix.com/p/test" } },
    "AKX-2026-0101-0003": { status: "approved", public: true, issue: { ...base.issue, url: "" } },
    "AKX-2026-0101-0004": { status: "draft", public: true, issue: { ...base.issue, url: "https://read.arthrokinetix.com/p/test" } },
  };
  const writePiece = (dir, id, fields) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ ...base, id, ...fields }));
    fs.copyFileSync(path.join(FIXTURE, "piece.svg"), path.join(dir, `${id}.svg`));
    for (const png of [`${id}.png`, `${id}-cover.png`]) fs.copyFileSync(path.join(FIXTURE, "piece.png"), path.join(dir, png));
  };
  for (const [id, fields] of Object.entries(cases)) writePiece(vault, id, fields);
  // A publishable-looking file inside _drafts must never be read
  writePiece(path.join(vault, "_drafts"), "AKX-2026-0101-0009", cases["AKX-2026-0101-0001"]);
  return vault;
}

function sync(vault, site) {
  return spawnSync(process.execPath, [SYNC], { env: { ...process.env, VAULT_ART_DIR: vault, SITE_ROOT: site }, encoding: "utf8" });
}

const listing = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);

test("sync copies only approved, public pieces with an issue URL, and only whitelisted fields", () => {
  const site = tmp("site");
  const result = sync(makeVault(), site);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(listing(path.join(site, "src/content/pieces")), ["AKX-2026-0101-0001.json"]);
  assert.deepEqual(listing(path.join(site, "public/pieces")), [
    "AKX-2026-0101-0001-cover.png",
    "AKX-2026-0101-0001.png",
    "AKX-2026-0101-0001.svg",
  ]);
  const piece = JSON.parse(fs.readFileSync(path.join(site, "src/content/pieces/AKX-2026-0101-0001.json"), "utf8"));
  for (const field of ["draftReflection", "composition", "review", "memoryApplied", "pendingMarks", "candidateLexiconChanges", "draft"]) {
    assert.ok(!(field in piece), `${field} must not be copied`);
  }
  assert.ok(!("checkRow" in piece.marks[0]), "checkRow must not be copied");
  assert.ok(!("note" in piece.issue), "the issue note path must not be copied");
  assert.equal(listing(path.join(site, "src/content/legacy")).length, 1);
  assert.deepEqual(listing(path.join(site, "src/content/genesis")), ["genesis.json"]);
});

test("a piece that stops being public is removed on the next sync", () => {
  const site = tmp("site");
  const vault = makeVault();
  assert.equal(sync(vault, site).status, 0);
  const file = path.join(vault, "AKX-2026-0101-0001.json");
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), public: false }));
  assert.equal(sync(vault, site).status, 0);
  assert.deepEqual(listing(path.join(site, "src/content/pieces")), []);
  assert.deepEqual(listing(path.join(site, "public/pieces")), []);
});

test("sync refuses malformed JSON and changes nothing", () => {
  const site = tmp("site");
  const vault = makeVault();
  assert.equal(sync(vault, site).status, 0);
  const before = listing(path.join(site, "src/content/pieces"));
  fs.writeFileSync(path.join(vault, "AKX-2026-0101-0005.json"), '{"id": "AKX-2026-0101-0005",');
  const result = sync(vault, site);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /not valid JSON/);
  assert.deepEqual(listing(path.join(site, "src/content/pieces")), before);
});

test("sync refuses an SVG with a script or an external reference", () => {
  for (const bad of ['<script>alert(1)</script>', '<image href="https://example.com/x.png"/>', '<rect onload="x()"/>']) {
    const vault = makeVault();
    const svg = path.join(vault, "AKX-2026-0101-0001.svg");
    fs.writeFileSync(svg, fs.readFileSync(svg, "utf8").replace("</svg>", `${bad}</svg>`));
    const result = sync(vault, tmp("site"));
    assert.notEqual(result.status, 0, `should refuse ${bad}`);
  }
});

// Build checks run against a copy of the site with the synced fixture content
function siteCopy() {
  const copy = tmp("build");
  for (const name of ["astro.config.mjs", "package.json", "tsconfig.json", "src", "public", "scripts"]) {
    fs.cpSync(path.join(SITE, name), path.join(copy, name), { recursive: true });
  }
  fs.symlinkSync(path.join(SITE, "node_modules"), path.join(copy, "node_modules"), "dir");
  assert.equal(sync(makeVault(), copy).status, 0);
  return copy;
}

function build(site) {
  return spawnSync(path.join(SITE, "node_modules/.bin/astro"), ["build", "--root", site], { cwd: site, encoding: "utf8" });
}

test("the build succeeds with valid content and makes the piece page", () => {
  const site = siteCopy();
  const result = build(site);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.ok(fs.existsSync(path.join(site, "dist/pieces/AKX-2026-0101-0001/index.html")));
  assert.ok(!fs.existsSync(path.join(site, "dist/pieces/AKX-2026-0101-0002")));
});

test("the build fails on malformed JSON", () => {
  const site = siteCopy();
  fs.writeFileSync(path.join(site, "src/content/pieces/AKX-2026-0101-0001.json"), '{"id": "AKX-2026-0101-0001", "title": ');
  assert.notEqual(build(site).status, 0);
});

test("the build fails on a non-public piece or an unexpected field", () => {
  for (const change of [{ public: false }, { status: "draft" }, { draftReflection: "private" }]) {
    const site = siteCopy();
    const file = path.join(site, "src/content/pieces/AKX-2026-0101-0001.json");
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), ...change }));
    assert.notEqual(build(site).status, 0, `build should fail for ${JSON.stringify(change)}`);
  }
});
