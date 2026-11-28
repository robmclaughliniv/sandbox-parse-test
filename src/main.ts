import type { ParseMetrics, WorkerRequest, WorkerResponse } from "./types";
import SavWorker from "./worker?worker";

const FIXTURE_SUITE = [
  "269.sav",
  "265.sav",
  "264_ohne_Mods.sav",
  "Dunarr-076.sav",
  "Another-1-2.sav",
  "Ported-11-to-12-Exp.sav",
  "Fresh-1.1-Dismantled.sav",
  "Release-032.sav",
  "pep-modtest-1.sav",
  "Dunarr-019.sav",
  "Dunarr-027.sav",
] as const;

const resultsEl = document.getElementById("results")!;
const envEl = document.getElementById("env")!;
const filePicker = document.getElementById("file-picker") as HTMLInputElement;
const runSuiteBtn = document.getElementById("run-suite")!;
const run269Btn = document.getElementById("run-269-thrice")!;
const dropZone = document.getElementById("drop-zone")!;

const suiteResults: ParseMetrics[] = [];

function renderEnv() {
  const mem = performance.memory;
  const lines = [
    `User agent: ${navigator.userAgent}`,
    mem
      ? `JS heap (now): ${(mem.usedJSHeapSize / 1024 / 1024).toFixed(1)} MB (limit ${(mem.jsHeapSizeLimit / 1024 / 1024).toFixed(0)} MB)`
      : "performance.memory not available (use Chrome with --enable-precise-memory-info)",
    `Library: @etothepii/satisfactory-file-parser@4.1.2`,
  ];
  envEl.innerHTML = `<pre>${lines.join("\n")}</pre>`;
}

function renderResults() {
  if (suiteResults.length === 0) {
    resultsEl.innerHTML = "<p>No runs yet.</p>";
    return;
  }
  const rows = suiteResults
    .map(
      (m) => `<tr>
      <td>${m.fileName}</td>
      <td>${m.header.saveHeaderVersion}/${m.header.saveVersion}/${m.header.buildVersion}</td>
      <td>${m.chunk.compressedFileSize} → ${m.chunk.totalDecompressedSize}</td>
      <td>${m.chunk.wallTimeMs.toFixed(0)} ms</td>
      <td>${m.parseMs.toFixed(0)} ms</td>
      <td>${m.peakHeapMb?.toFixed(1) ?? "—"} MB</td>
      <td>${m.objectCount}</td>
      <td>${m.warnings.rawBytesCount + m.warnings.trailingDataCount}</td>
      <td class="${m.error ? "status-fail" : "status-ok"}">${m.error ?? "ok"}</td>
    </tr>`,
    )
    .join("");
  resultsEl.innerHTML = `
    <table class="fixture-table">
      <thead><tr>
        <th>File</th><th>H/S/B ver</th><th>body bytes</th><th>inflate</th><th>parse</th><th>peak heap</th><th>objects</th><th>warn</th><th>status</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <pre>${JSON.stringify(suiteResults.at(-1)?.probes ?? [], null, 2)}</pre>
  `;
}

async function postFinding(relativePath: string, data: unknown) {
  await fetch("/api/findings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ relativePath, data }),
  });
}

function median(nums: number[]): number {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

function runInWorker(
  fileName: string,
  buffer: ArrayBuffer,
  runProbes: boolean,
): Promise<{ metrics: ParseMetrics; classNamesFull?: string[]; pagePeakHeapMb?: number }> {
  return new Promise((resolve, reject) => {
    const worker = new SavWorker();
    let pagePeak = 0;
    const heapPoll = window.setInterval(() => {
      if (performance.memory) {
        pagePeak = Math.max(pagePeak, performance.memory.usedJSHeapSize);
      }
    }, 100);

    worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      if (msg.kind === "error") {
        clearInterval(heapPoll);
        worker.terminate();
        reject(new Error(msg.message));
        return;
      }
      if (msg.kind === "metrics") {
        clearInterval(heapPoll);
        const metrics = { ...msg.metrics };
        const pagePeakHeapMb = pagePeak > 0 ? pagePeak / 1024 / 1024 : undefined;
        worker.terminate();
        resolve({ metrics, classNamesFull: msg.classNamesFull, pagePeakHeapMb });
      }
    };

    worker.onerror = (e) => {
      clearInterval(heapPoll);
      worker.terminate();
      reject(e);
    };

    const copy = buffer.slice(0);
    const req: WorkerRequest = {
      kind: "parse",
      fileName,
      buffer: copy,
      runProbes,
    };
    worker.postMessage(req, [copy]);
  });
}

async function loadFixture(name: string): Promise<ArrayBuffer> {
  const res = await fetch(`/fixtures/${encodeURIComponent(name)}`);
  if (!res.ok) {
    throw new Error(`Missing fixture ${name}: ${res.status}`);
  }
  return res.arrayBuffer();
}

async function parseFile(fileName: string, buffer: ArrayBuffer, runProbes: boolean) {
  resultsEl.innerHTML = `<p>Parsing <code>${fileName}</code>…</p>`;
  const { metrics, classNamesFull } = await runInWorker(fileName, buffer, runProbes);
  suiteResults.push(metrics);
  if (classNamesFull) {
    const short = [...new Set(classNamesFull.map((p) => {
      const seg = p.split("/").pop() ?? p;
      const dot = seg.lastIndexOf(".");
      return dot >= 0 ? seg.slice(dot + 1) : seg;
    }))].sort();
    await postFinding("class-names.json", {
      classPaths: classNamesFull,
      shortNames: short,
    });
  }
  if (runProbes && metrics.probes.length > 0) {
    await postFinding(`probes/${fileName.replace(/\.sav$/, "")}.json`, {
      header: metrics.header,
      probes: metrics.probes,
    });
  }
  renderResults();
  return metrics;
}

async function runSuite() {
  suiteResults.length = 0;
  for (const name of FIXTURE_SUITE) {
    try {
      const buf = await loadFixture(name);
      const runProbes =
        name === "269.sav" || name === "265.sav" || name === "Another-1-2.sav" || name === "Ported-11-to-12-Exp.sav";
      await parseFile(name, buf, runProbes);
    } catch (e) {
      suiteResults.push({
        fileName: name,
        headerMs: 0,
        chunkMs: 0,
        parseMs: 0,
        totalMs: 0,
        levelCount: 0,
        objectCount: 0,
        warnings: { rawBytesCount: 0, trailingDataCount: 0, topWarningTypes: [] },
        header: {
          saveHeaderVersion: 0,
          saveVersion: 0,
          buildVersion: 0,
          mapName: "",
          mapOptions: "",
          sessionName: "",
          playDurationSeconds: 0,
          saveDateTimeTicks: 0n,
          sessionVisibility: 0,
        },
        headerLibraryMatch: false,
        chunk: { compressedFileSize: 0, totalDecompressedSize: 0, chunkCount: 0, wallTimeMs: 0 },
        probes: [],
        classNameShortListCount: 0,
        error: e instanceof Error ? e.message : String(e),
      });
      renderResults();
    }
  }
}

async function run269Thrice() {
  const buf = await loadFixture("269.sav");
  const parseTimes: number[] = [];
  const peaks: number[] = [];
  suiteResults.length = 0;
  for (let i = 0; i < 3; i++) {
    const { metrics } = await runInWorker(`269-run-${i + 1}.sav`, buf.slice(0), i === 1);
    parseTimes.push(metrics.parseMs);
    if (metrics.peakHeapMb) {
      peaks.push(metrics.peakHeapMb);
    }
    suiteResults.push({ ...metrics, fileName: `269.sav run ${i + 1}` });
  }
  const summary = {
    medianParseMs: median(parseTimes),
    maxPeakHeapMb: peaks.length ? Math.max(...peaks) : undefined,
    runs: parseTimes,
    peaks,
  };
  await postFinding("heap-269.json", summary);
  renderResults();
  const note = document.createElement("pre");
  note.textContent = `269 median parse: ${summary.medianParseMs.toFixed(0)} ms, max peak: ${summary.maxPeakHeapMb?.toFixed(1) ?? "?"} MB`;
  resultsEl.prepend(note);
}

filePicker.addEventListener("change", () => {
  const file = filePicker.files?.[0];
  if (!file) {
    return;
  }
  void file.arrayBuffer().then((buf) => parseFile(file.name, buf, true));
});

runSuiteBtn.addEventListener("click", () => {
  void runSuite();
});

run269Btn.addEventListener("click", () => {
  void run269Thrice();
});

dropZone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropZone.classList.add("drag-over");
});
dropZone.addEventListener("dragleave", () => dropZone.classList.remove("drag-over"));
dropZone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropZone.classList.remove("drag-over");
  const file = e.dataTransfer?.files[0];
  if (file?.name.endsWith(".sav")) {
    void file.arrayBuffer().then((buf) => parseFile(file.name, buf, true));
  }
});

declare global {
  interface Performance {
    memory?: {
      usedJSHeapSize: number;
      totalJSHeapSize: number;
      jsHeapSizeLimit: number;
    };
  }
}

async function benchmark269InBrowser(runs = 3) {
  return benchmarkFile("269.sav", runs);
}

async function benchmarkFile(fileName: string, runs = 3) {
  const buf = await loadFixture(fileName);
  const parseTimes: number[] = [];
  const workerPeaks: number[] = [];
  const pagePeaks: number[] = [];
  let lastMetrics: ParseMetrics | undefined;

  for (let i = 0; i < runs; i++) {
    const { metrics, pagePeakHeapMb } = await runInWorker(
      `${fileName} run ${i + 1}`,
      buf.slice(0),
      false,
    );
    parseTimes.push(metrics.parseMs);
    if (metrics.peakHeapMb != null) {
      workerPeaks.push(metrics.peakHeapMb);
    }
    if (pagePeakHeapMb != null) {
      pagePeaks.push(pagePeakHeapMb);
    }
    lastMetrics = metrics;
  }

  return {
    fileName,
    parseTimes,
    medianParseMs: median(parseTimes),
    maxWorkerPeakHeapMb: workerPeaks.length ? Math.max(...workerPeaks) : null,
    maxPagePeakHeapMb: pagePeaks.length ? Math.max(...pagePeaks) : null,
    objectCount: lastMetrics?.objectCount,
    rawBytesCount: lastMetrics?.warnings.rawBytesCount,
    trailingDataCount: lastMetrics?.warnings.trailingDataCount,
  };
}

declare global {
  interface Window {
    __spike?: {
      benchmark269: typeof benchmark269InBrowser;
      benchmarkFile: typeof benchmarkFile;
      runSuite: typeof runSuite;
    };
  }
}

window.__spike = { benchmark269: benchmark269InBrowser, benchmarkFile, runSuite };

renderEnv();
renderResults();