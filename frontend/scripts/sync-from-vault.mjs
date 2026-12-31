// Copy the public, whitelisted subset of the vault's "40 Art" into the site.
//
//   npm run sync            (VAULT_ART_DIR overrides the vault path)
//
// Series I pieces are copied only when status is "approved", public is true and
// the issue URL is set: nothing reaches the site before its issue has been sent.
// Only whitelisted fields are copied. Drafts, reviews, memory, issues, review
// notes, reflections and the composition spec are never read or copied.
// The managed folders are rebuilt on every run, so a piece that stops being
// public disappears. Prints a summary of what changed; doesn't commit.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const VAULT = process.env.VAULT_ART_DIR ?? "/Users/kpj/Arthrokinetix/40 Art";
const SITE = process.env.SITE_ROOT ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const OUT = {
  pieces: path.join(SITE, "src/content/pieces"),
  piecesPublic: path.join(SITE, "public/pieces"),
  legacy: path.join(SITE, "src/content/legacy"),
  legacyPublic: path.join(SITE, "public/legacy"),
  genesis: path.join(SITE, "src/content/genesis"),
  genesisPublic: path.join(SITE, "public/genesis"),
};

const PIECE_ID = /^AKX-\d{4}-\d{4}-\d{4}$/;
const LEGACY_ID = /^AKX-2025-\d{4}-[0-9A-F]{4}$/;
const GENESIS_ID = "ARTHROKINETIX-001";

function fail(message) {
  console.error(`sync: ${message}\nNothing was changed.`);
  process.exit(1);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    fail(`${path.basename(file)} is not valid JSON (${error.message})`);
  }
}

// Inline SVG is only safe if it can't run code or load anything
function checkSvg(file) {
  const svg = fs.readFileSync(file, "utf8");
  const bad = [
    [/<script/i, "<script>"],
    [/<foreignObject/i, "<foreignObject>"],
    [/\son[a-z]+\s*=/i, "an on* event attribute"],
    [/(?:xlink:)?href\s*=\s*["'](?!#)/i, "an external href"],
    [/url\(\s*["']?(?!#)/i, "an external url()"],
  ].find(([pattern]) => pattern.test(svg));
  if (bad) fail(`${path.basename(file)} contains ${bad[1]}`);
  return svg;
}

function requireFile(file) {
  if (!fs.existsSync(file)) fail(`missing file ${path.basename(file)}`);
  return file;
}

function issueUrl(piece) {
  return piece.issue?.url || piece.issue_url || "";
}

function isPublishable(piece) {
  return (
    PIECE_ID.test(piece.id ?? "") &&
    piece.series === "I" &&
    piece.status === "approved" &&
    piece.public === true &&
    /^https:\/\//.test(issueUrl(piece))
  );
}

function pickPiece(p) {
  return {
    id: p.id,
    title: p.title,
    series: p.series,
    status: p.status,
    public: p.public,
    date: p.approved_at || p.generated,
    issue: { number: p.issue?.number, title: p.issue?.title, url: issueUrl(p) },
    // subspecialty drives the art's style; the label, if set, is what the site shows
    subspecialty: p.subspecialtyLabel || p.subspecialty,
    emotionalProfile: p.emotionalProfile,
    dominantEmotion: p.dominantEmotion,
    lexiconVersion: p.lexiconVersion,
    caption: p.caption,
    alt: p.alt,
    compositionNote: p.compositionNote,
    marks: (p.marks ?? []).map((m) => ({
      label: m.label,
      value: m.value,
      citation: m.citation,
      pmid: m.pmid ?? "",
    })),
    files: { svg: `${p.id}.svg`, png: `${p.id}.png`, cover: `${p.id}-cover.png` },
  };
}

function pickLegacy(l) {
  return {
    id: l.id,
    series: "0",
    title: l.title,
    date: l.date,
    subspecialty: l.subspecialty,
    files: { svg: `${l.id}.svg` },
  };
}

function pickGenesis(g) {
  const tx = (t) => ({ hash: t.hash, block: t.block, timestamp: t.timestamp });
  return {
    id: g.id,
    series: "0",
    title: g.title,
    label: g.label,
    chain: g.chain,
    contract: g.contract,
    contractName: g.contractName,
    tokenId: g.tokenId,
    mintTransaction: tx(g.mintTransaction),
    provenanceCertificate: {
      tokenId: g.provenanceCertificate.tokenId,
      transaction: tx(g.provenanceCertificate.transaction),
    },
    arweave: g.arweave,
    svg: { file: "genesis.svg", bytes: g.svg.bytes, sha256: g.svg.sha256 },
  };
}

// Plan every copy first; write only if everything checks out
const plan = []; // [targetFile, contents]
const json = (data) => JSON.stringify(data, null, 2) + "\n";

if (!fs.existsSync(VAULT)) fail(`vault folder not found: ${VAULT}`);

// Series I: top level of 40 Art only (never _drafts, _reviews, _memory)
const skipped = [];
for (const name of fs.readdirSync(VAULT).sort()) {
  if (!/^AKX-.*\.json$/.test(name)) continue;
  const piece = readJson(path.join(VAULT, name));
  if (!isPublishable(piece)) {
    skipped.push(`${piece.id ?? name} (status ${piece.status}, public ${piece.public}, issue URL ${issueUrl(piece) ? "set" : "empty"})`);
    continue;
  }
  const picked = pickPiece(piece);
  plan.push([path.join(OUT.pieces, `${piece.id}.json`), json(picked)]);
  plan.push([path.join(OUT.piecesPublic, picked.files.svg), checkSvg(requireFile(path.join(VAULT, picked.files.svg)))]);
  for (const png of [picked.files.png, picked.files.cover]) {
    plan.push([path.join(OUT.piecesPublic, png), fs.readFileSync(requireFile(path.join(VAULT, png)))]);
  }
}

// Series 0: the nine legacy pieces (canonical SVG only) and Genesis
const legacyDir = path.join(VAULT, "_legacy");
for (const name of fs.readdirSync(legacyDir).sort()) {
  if (!/^AKX-2025-.*\.json$/.test(name)) continue;
  const legacy = readJson(path.join(legacyDir, name));
  if (!LEGACY_ID.test(legacy.id ?? "")) fail(`unexpected legacy ID in ${name}`);
  const picked = pickLegacy(legacy);
  plan.push([path.join(OUT.legacy, `${legacy.id}.json`), json(picked)]);
  plan.push([path.join(OUT.legacyPublic, picked.files.svg), checkSvg(requireFile(path.join(legacyDir, picked.files.svg)))]);
}
const genesis = readJson(requireFile(path.join(legacyDir, "ARTHROKINETIX-001-GENESIS.json")));
if (genesis.id !== GENESIS_ID) fail("unexpected Genesis ID");
plan.push([path.join(OUT.genesis, "genesis.json"), json(pickGenesis(genesis))]);
const genesisSvg = fs.readFileSync(requireFile(path.join(legacyDir, "ARTHROKINETIX-001-GENESIS.svg")));
checkSvg(path.join(legacyDir, "ARTHROKINETIX-001-GENESIS.svg"));
if (createHash("sha256").update(genesisSvg).digest("hex") !== genesis.svg.sha256) fail("Genesis SVG doesn't match its recorded sha256");
plan.push([path.join(OUT.genesisPublic, "genesis.svg"), genesisSvg]);

// Snapshot what's there now, rebuild the managed folders, then compare
const hash = (data) => createHash("sha256").update(data).digest("hex");
const before = new Map();
for (const dir of Object.values(OUT)) {
  if (!fs.existsSync(dir)) continue;
  for (const name of fs.readdirSync(dir)) before.set(path.join(dir, name), hash(fs.readFileSync(path.join(dir, name))));
}
for (const dir of Object.values(OUT)) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}
for (const [file, data] of plan) fs.writeFileSync(file, data);

const rel = (file) => path.relative(SITE, file);
const added = [], changed = [];
for (const [file, data] of plan) {
  if (!before.has(file)) added.push(rel(file));
  else if (before.get(file) !== hash(data)) changed.push(rel(file));
}
const planned = new Set(plan.map(([file]) => file));
const removed = [...before.keys()].filter((file) => !planned.has(file)).map(rel);

const count = (dir) => plan.filter(([file]) => file.startsWith(dir + path.sep) && file.endsWith(".json")).length;
console.log(`Series I: ${count(OUT.pieces)} public piece(s)   Series 0: ${count(OUT.legacy)} legacy + Genesis`);
if (skipped.length) console.log(`Not public yet: ${skipped.join("; ")}`);
console.log(`Added ${added.length}, changed ${changed.length}, removed ${removed.length}`);
for (const [label, list] of [["+", added], ["~", changed], ["-", removed]]) for (const f of list) console.log(`  ${label} ${f}`);
