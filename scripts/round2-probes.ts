import fs from "node:fs";
import path from "node:path";
import { Parser } from "@etothepii/satisfactory-file-parser";
import { readSaveHeader } from "../src/header";
import { collectWarnings } from "../src/probes";
import {
  allObjects,
  runRound2Analysis,
  triageRow,
} from "../src/round2";

const root = path.resolve(import.meta.dirname, "..");
const fixturesDir = path.join(root, "fixtures");
const outDir = path.join(root, "findings", "round2");

function jsonReplacer(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}

function listRobFixtures(): string[] {
  return fs
    .readdirSync(fixturesDir)
    .filter((f) => f.startsWith("rob-") && f.endsWith(".sav"))
    .sort();
}

function parseFile(fileName: string) {
  const filePath = path.join(fixturesDir, fileName);
  const file = fs.readFileSync(filePath);
  const buffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
  const { fields } = readSaveHeader(buffer);
  const t0 = performance.now();
  const save = Parser.ParseSave(fileName, buffer, { throwErrors: false });
  const parseMs = performance.now() - t0;
  const objects = allObjects(save);
  const warnings = collectWarnings(save);
  return { fileName, fileBytes: file.length, fields, save, parseMs, objectCount: objects.length, warnings };
}

function pickPrimary(triage: ReturnType<typeof triageRow>[]): {
  primary: string;
  secondary: string | null;
} {
  const saves12 = triage.filter((t) => t.label === "1.2");
  if (saves12.length > 0) {
    const primary = saves12.reduce((a, b) =>
      (a.fileBytes as number) > (b.fileBytes as number) ? a : b,
    ).fileName as string;
    const secondary = triage.find((t) => t.fileName !== primary)?.fileName as string | undefined;
    return { primary, secondary: secondary ?? null };
  }
  const largest = triage.reduce((a, b) =>
    (a.fileBytes as number) > (b.fileBytes as number) ? a : b,
  );
  const other = triage.find((t) => t.fileName !== largest.fileName)?.fileName as string | undefined;
  return { primary: largest.fileName as string, secondary: other ?? null };
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const files = listRobFixtures();
  if (files.length === 0) {
    throw new Error("No fixtures/rob-*.sav files found");
  }

  const parsed = files.map((f) => parseFile(f));
  const triage = parsed.map((p) => triageRow(p.fileName, p.fileBytes, p.fields));
  const { primary, secondary } = pickPrimary(triage);
  const primaryParsed = parsed.find((p) => p.fileName === primary)!;
  const secondaryParsed = secondary ? parsed.find((p) => p.fileName === secondary) : undefined;

  fs.writeFileSync(
    path.join(outDir, "triage.json"),
    JSON.stringify({ fixtures: triage, primaryFixture: primary, beforeAfterPair: null }, jsonReplacer, 2),
  );

  const analysis = runRound2Analysis(
    primaryParsed.save,
    primary,
    secondaryParsed?.save ?? null,
    secondary,
    parsed.map((p) => ({ file: p.fileName, fields: p.fields, fileBytes: p.fileBytes })),
  );

  fs.writeFileSync(path.join(outDir, "trailing-data.json"), JSON.stringify(analysis.trailingData, null, 2));
  fs.writeFileSync(path.join(outDir, "transport.json"), JSON.stringify(analysis.transport, null, 2));
  fs.writeFileSync(path.join(outDir, "belt-graph.json"), JSON.stringify(analysis.beltGraph, null, 2));
  fs.writeFileSync(path.join(outDir, "lightweight.json"), JSON.stringify(analysis.lightweight, null, 2));
  fs.writeFileSync(path.join(outDir, "stable-ids.json"), JSON.stringify(analysis.stableIds, null, 2));
  fs.writeFileSync(path.join(outDir, "map-markers.json"), JSON.stringify(analysis.mapMarkers, null, 2));

  const nodePerf = parsed.map((p) => ({
    fileName: p.fileName,
    parseMs: p.parseMs,
    objectCount: p.objectCount,
    rawBytesCount: p.warnings.rawBytesCount,
    trailingDataCount: p.warnings.trailingDataCount,
  }));
  fs.writeFileSync(path.join(outDir, "node-parse.json"), JSON.stringify(nodePerf, null, 2));

  const memRows: Record<string, unknown>[] = [];
  for (const p of parsed) {
    const before = process.memoryUsage().rss;
    Parser.ParseSave(p.fileName, fs.readFileSync(path.join(fixturesDir, p.fileName)).buffer, {
      throwErrors: false,
    });
    const after = process.memoryUsage();
    memRows.push({
      fileName: p.fileName,
      rssAfterParseMb: after.rss / 1048576,
      heapAfterParseMb: after.heapUsed / 1048576,
      rssDeltaMb: (after.rss - before) / 1048576,
    });
  }
  fs.writeFileSync(path.join(outDir, "memory-node-rss.json"), JSON.stringify(memRows, null, 2));

  console.log(
    JSON.stringify(
      {
        primary,
        triageCount: triage.length,
        outputDir: outDir,
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});