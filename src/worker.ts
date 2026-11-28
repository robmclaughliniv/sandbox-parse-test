/// <reference lib="webworker" />
import { Parser } from "@etothepii/satisfactory-file-parser";
import { benchmarkChunkInflate } from "./chunks";
import { headersMatch, readSaveHeader } from "./header";
import {
  collectClassAndRecipePaths,
  collectWarnings,
  excerptForProbe,
  runProbes,
} from "./probes";
import type { ParseMetrics, WorkerRequest, WorkerResponse } from "./types";

function post(msg: WorkerResponse) {
  self.postMessage(msg);
}

async function parseSave(
  fileName: string,
  buffer: ArrayBuffer,
  runProbesFlag: boolean,
): Promise<void> {
  const t0 = performance.now();
  post({ kind: "progress", message: "header" });

  const { fields, headerByteLength } = readSaveHeader(buffer);
  const headerMs = performance.now() - t0;

  post({ kind: "progress", message: "inflate" });
  const chunkStart = performance.now();
  const chunkResult = await benchmarkChunkInflate(buffer, headerByteLength);
  const chunkMs = performance.now() - chunkStart;

  let libraryDecompressedSize: number | undefined;
  let save: ReturnType<typeof Parser.ParseSave> | undefined;
  let parseMs = 0;
  let headerLibraryMatch = false;
  let error: string | undefined;

  let workerPeakBytes = 0;
  const memSample = self.setInterval(() => {
    const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    if (mem) {
      workerPeakBytes = Math.max(workerPeakBytes, mem.usedJSHeapSize);
    }
  }, 50);

  try {
    const parseStart = performance.now();
    save = Parser.ParseSave(fileName, buffer, {
      throwErrors: false,
      onDecompressedSaveBody: (body) => {
        libraryDecompressedSize = body.byteLength;
      },
      onProgressCallback: (progress, msg) => {
        if (progress >= 0.99 || (msg && msg.includes("finished"))) {
          post({ kind: "progress", message: msg ?? "parse" });
        }
      },
    });
    parseMs = performance.now() - parseStart;
    headerLibraryMatch = headersMatch(fields, save.header);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  } finally {
    clearInterval(memSample);
  }

  if (!save) {
    const metrics: ParseMetrics = {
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
    post({ kind: "metrics", metrics });
    return;
  }

  const levels = Object.values(save.levels);
  const objectCount = levels.reduce((n, l) => n + l.objects.length, 0);
  const warnings = collectWarnings(save);
  const { classPaths } = collectClassAndRecipePaths(save);
  const probes = runProbesFlag ? runProbes(save, fileName) : [];

  const peakHeapMb =
    workerPeakBytes > 0 ? workerPeakBytes / 1024 / 1024 : undefined;

  const metrics: ParseMetrics = {
    fileName,
    headerMs,
    chunkMs,
    parseMs,
    totalMs: performance.now() - t0,
    peakHeapMb,
    levelCount: levels.length,
    objectCount,
    warnings,
    header: fields,
    headerLibraryMatch,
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

  post({
    kind: "metrics",
    metrics,
    classNamesFull: runProbesFlag && fileName.includes("269") ? classPaths : undefined,
  });

  if (runProbesFlag && probes.length > 0) {
    post({
      kind: "progress",
      message: JSON.stringify({
        probeExcerpt: excerptForProbe(probes),
        fileName,
      }),
    });
  }
}

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  if (req.kind === "terminate") {
    return;
  }
  const buffer = req.buffer;
  parseSave(req.fileName, buffer, req.runProbes).catch((e) => {
    post({ kind: "error", message: e instanceof Error ? e.message : String(e) });
  });
};