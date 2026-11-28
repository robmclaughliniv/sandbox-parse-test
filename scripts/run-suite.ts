import fs from "node:fs";
import path from "node:path";
import { Parser } from "@etothepii/satisfactory-file-parser";
import { benchmarkChunkInflate } from "../src/chunks";
import { headersMatch, readSaveHeader } from "../src/header";
import {
  collectClassAndRecipePaths,
  collectWarnings,
  excerptForProbe,
  runProbes,
} from "../src/probes";
import type { ParseMetrics } from "../src/types";
import { FIXTURE_SUITE } from "./fixture-list";

const root = path.resolve(import.meta.dirname, "..");
const fixturesDir = path.join(root, "fixtures");
const findingsDir = path.join(root, "findings");

function jsonReplacer(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}

function median(nums: number[]): number {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

async function parseOne(fileName: string, withProbes: boolean): Promise<ParseMetrics> {
  const filePath = path.join(fixturesDir, fileName);
  const buffer = fs.readFileSync(filePath).buffer as ArrayBuffer;
  const t0 = performance.now();
  const { fields, headerByteLength } = readSaveHeader(buffer);
  const headerMs = performance.now() - t0;
  const chunkResult = await benchmarkChunkInflate(buffer, headerByteLength);
  const chunkMs = chunkResult.wallTimeMs;

  let libraryDecompressedSize: number | undefined;
  let error: string | undefined;
  let save: ReturnType<typeof Parser.ParseSave> | undefined;
  const parseStart = performance.now();
  try {
    save = Parser.ParseSave(fileName, buffer, {
      throwErrors: false,
      onDecompressedSaveBody: (body) => {
        libraryDecompressedSize = body.byteLength;
      },
    });
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const parseMs = performance.now() - parseStart;

  if (!save) {
    return {
      fileName,
      headerMs,
      chunkMs,
      parseMs,
      totalMs: performance.now() - t0,
      levelCount: 0,
      objectCount: 0,
      warnings: { rawBytesCount: 0, trailingDataCount: 0, topWarningTypes: [] },
      header: fields,
      headerLibraryMatch: false,
      chunk: {
        compressedFileSize: chunkResult.compressedFileSize,
        totalDecompressedSize: chunkResult.totalDecompressedSize,
        chunkCount: chunkResult.chunkCount,
        wallTimeMs: chunkResult.wallTimeMs,
      },
      libraryDecompressedSize,
      probes: [],
      classNameShortListCount: 0,
      error,
    };
  }

  const levels = Object.values(save.levels);
  const objectCount = levels.reduce((n, l) => n + l.objects.length, 0);
  const warnings = collectWarnings(save);
  const { classPaths } = collectClassAndRecipePaths(save);
  const probes = withProbes ? runProbes(save, fileName) : [];

  return {
    fileName,
    headerMs,
    chunkMs,
    parseMs,
    totalMs: performance.now() - t0,
    levelCount: levels.length,
    objectCount,
    warnings,
    header: fields,
    headerLibraryMatch: headersMatch(fields, save.header),
    chunk: {
      compressedFileSize: chunkResult.compressedFileSize,
      totalDecompressedSize: chunkResult.totalDecompressedSize,
      chunkCount: chunkResult.chunkCount,
      wallTimeMs: chunkResult.wallTimeMs,
    },
    libraryDecompressedSize,
    probes,
    classNameShortListCount: classPaths.length,
    error,
  };
}

async function main() {
  fs.mkdirSync(findingsDir, { recursive: true });
  fs.mkdirSync(path.join(findingsDir, "probes"), { recursive: true });

  const all: ParseMetrics[] = [];
  for (const name of FIXTURE_SUITE) {
    console.log("Parsing", name);
    const runProbes =
      name === "269.sav" ||
      name === "265.sav" ||
      name === "Another-1-2.sav" ||
      name === "Ported-11-to-12-Exp.sav";
    const m = await parseOne(name, runProbes);
    all.push(m);
    if (runProbes && m.probes.length) {
      fs.writeFileSync(
        path.join(findingsDir, "probes", `${name.replace(/\.sav$/, "")}.json`),
        JSON.stringify(
          { header: m.header, probes: m.probes, example: excerptForProbe(m.probes) },
          jsonReplacer,
          2,
        ),
      );
    }
  }

  const buf269 = fs.readFileSync(path.join(fixturesDir, "269.sav"));
  const runs: number[] = [];
  for (let i = 0; i < 3; i++) {
    const m = await parseOne("269.sav", i === 1);
    runs.push(m.parseMs);
  }
  const med = median(runs);
  const save269 = Parser.ParseSave("269.sav", buf269.buffer, { throwErrors: false });
  const { classPaths, shortNames } = collectClassAndRecipePaths(save269);
  fs.writeFileSync(
    path.join(findingsDir, "class-names.json"),
    JSON.stringify({ classPaths, shortNames }, null, 2),
  );
  fs.writeFileSync(
    path.join(findingsDir, "heap-269.json"),
    JSON.stringify({ medianParseMs: med, runs, note: "Node.js heap — use browser suite for go/no-go bar" }, null, 2),
  );
  fs.writeFileSync(path.join(findingsDir, "suite-results.json"), JSON.stringify(all, jsonReplacer, 2));
  console.log(JSON.stringify({ median269: med, fixtures: all.length }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});