// Every collection is strict: a missing field, an extra field or a piece that
// isn't approved and public fails the build. The sync script is the first gate;
// this is the second.
import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const txHash = z.string().regex(/^0x[0-9a-f]{64}$/);

const pieces = defineCollection({
  loader: glob({ pattern: "*.json", base: "./src/content/pieces" }),
  schema: z
    .object({
      id: z.string().regex(/^AKX-\d{4}-\d{4}-\d{4}$/),
      title: z.string().min(1),
      series: z.literal("I"),
      status: z.literal("approved"),
      public: z.literal(true),
      date: isoDate,
      issue: z.object({
        number: z.string().regex(/^\d{3}$/),
        title: z.string().min(1),
        url: z.url({ protocol: /^https$/ }),
      }).strict(),
      subspecialty: z.string().min(1),
      emotionalProfile: z.record(z.string(), z.number().min(0).max(1)),
      dominantEmotion: z.string(),
      lexiconVersion: z.string().regex(/^v\d+\.\d+$/),
      caption: z.string().min(1),
      alt: z.string().min(1),
      compositionNote: z.string().min(1),
      marks: z.array(
        z.object({
          label: z.string().min(1),
          value: z.string().min(1),
          citation: z.number().int().positive(),
          pmid: z.string().regex(/^\d*$/),
        }).strict(),
      ),
      files: z.object({ svg: z.string(), png: z.string(), cover: z.string() }).strict(),
    })
    .strict(),
});

const legacy = defineCollection({
  loader: glob({ pattern: "*.json", base: "./src/content/legacy" }),
  schema: z
    .object({
      id: z.string().regex(/^AKX-2025-\d{4}-[0-9A-F]{4}$/),
      series: z.literal("0"),
      title: z.string().min(1),
      date: isoDate,
      subspecialty: z.string().min(1),
      files: z.object({ svg: z.string() }).strict(),
    })
    .strict(),
});

const transaction = z.object({
  hash: txHash,
  block: z.number().int().positive(),
  timestamp: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/),
}).strict();

const genesis = defineCollection({
  loader: glob({ pattern: "*.json", base: "./src/content/genesis" }),
  schema: z
    .object({
      id: z.literal("ARTHROKINETIX-001"),
      series: z.literal("0"),
      title: z.string(),
      label: z.string(),
      chain: z.literal("ethereum-mainnet"),
      contract: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
      contractName: z.string(),
      tokenId: z.number().int().nonnegative(),
      mintTransaction: transaction,
      provenanceCertificate: z.object({
        tokenId: z.number().int().nonnegative(),
        transaction,
      }).strict(),
      arweave: z.object({ svg: z.string(), provenance: z.string() }).strict(),
      svg: z.object({ file: z.string(), bytes: z.number().int().positive(), sha256: hex64 }).strict(),
    })
    .strict(),
});

export const collections = { pieces, legacy, genesis };
