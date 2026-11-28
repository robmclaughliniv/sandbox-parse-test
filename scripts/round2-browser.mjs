/**
 * Chrome worker benchmark for rob-*.sav: median parse + worker-target heap via CDP.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { default as WebSocket } from "ws";

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.PORT ?? 5173);
const outDir = path.join(rootDir, "findings", "round2");
const debugPort = Number(process.env.CDP_PORT ?? 9226);

function listRobFixtures() {
  return fs
    .readdirSync(path.join(rootDir, "fixtures"))
    .filter((f) => f.startsWith("rob-") && f.endsWith(".sav"))
    .sort();
}

async function waitForDebugPort() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/version`);
      if (res.ok) {
        return;
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`CDP not up on ${debugPort}`);
}

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://localhost:${port}/`);
      if (res.ok) {
        return;
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Vite not up on ${port}`);
}

function connectPage(wsUrl) {
  const ws = new WebSocket(wsUrl);
  return new Promise((resolve, reject) => {
    ws.once("open", () => {
      let id = 0;
      const pending = new Map();
      const workerSessions = new Map();

      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.method === "Target.attachedToTarget") {
          workerSessions.set(msg.params.targetInfo.targetId, msg.params.sessionId);
        }
        if (msg.id && pending.has(msg.id)) {
          pending.get(msg.id)(msg);
          pending.delete(msg.id);
        }
      });

      const send = (method, params = {}, sessionId) =>
        new Promise((res, rej) => {
          const myId = ++id;
          pending.set(myId, (msg) => {
            if (msg.error) {
              rej(new Error(msg.error.message));
            } else {
              res(msg.result);
            }
          });
          const payload = { id: myId, method, params };
          if (sessionId) {
            payload.sessionId = sessionId;
          }
          ws.send(JSON.stringify(payload));
        });

      resolve({ ws, send, workerSessions });
    });
    ws.once("error", reject);
  });
}

async function pollWorkerHeap(send, workerSessions) {
  let maxBytes = 0;
  const targets = await send("Target.getTargets");
  for (const t of targets.targetInfos ?? []) {
    if (t.type !== "worker") {
      continue;
    }
    if (!workerSessions.has(t.targetId)) {
      try {
        const attached = await send("Target.attachToTarget", {
          targetId: t.targetId,
          flatten: true,
        });
        workerSessions.set(t.targetId, attached.sessionId);
      } catch {
        continue;
      }
    }
    const sessionId = workerSessions.get(t.targetId);
    if (!sessionId) {
      continue;
    }
    try {
      const usage = await send("HeapProfiler.getHeapUsage", {}, sessionId);
      if (usage?.usedSize != null) {
        maxBytes = Math.max(maxBytes, usage.usedSize);
      }
    } catch {
      // worker may have exited
    }
  }
  return maxBytes;
}

async function benchmarkFileWithWorkerHeap(send, workerSessions, fileName, runs) {
  await send("Target.setAutoAttach", {
    autoAttach: true,
    waitForDebuggerOnStart: false,
    flatten: true,
  });
  await send("Target.setDiscoverTargets", { discover: true });

  let cdpMaxBytes = 0;
  const poll = setInterval(() => {
    void pollWorkerHeap(send, workerSessions).then((n) => {
      cdpMaxBytes = Math.max(cdpMaxBytes, n);
    });
  }, 120);

  const bench = await send("Runtime.evaluate", {
    expression: `window.__spike.benchmarkFile(${JSON.stringify(fileName)}, ${runs})`,
    awaitPromise: true,
    returnByValue: true,
  });

  clearInterval(poll);
  await new Promise((r) => setTimeout(r, 200));
  cdpMaxBytes = Math.max(cdpMaxBytes, await pollWorkerHeap(send, workerSessions));

  return {
    bench: bench.result?.value,
    cdpMaxWorkerHeapMb: cdpMaxBytes > 0 ? cdpMaxBytes / 1048576 : null,
  };
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const fixtures = listRobFixtures();
  if (fixtures.length === 0) {
    throw new Error("No rob-*.sav fixtures");
  }

  await waitForServer();

  const chrome =
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const userDataDir = fs.mkdtempSync(path.join(rootDir, ".chrome-spike-"));
  const proc = spawn(
    chrome,
    [
      `--user-data-dir=${userDataDir}`,
      "--enable-precise-memory-info",
      "--headless=new",
      `--remote-debugging-port=${debugPort}`,
      "--disable-gpu",
      "--no-first-run",
      `http://localhost:${port}/`,
    ],
    { stdio: "ignore" },
  );

  await waitForDebugPort();
  const version = await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json();
  const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
  const page = targets.find((t) => t.type === "page");
  const { ws, send, workerSessions } = await connectPage(page.webSocketDebuggerUrl);
  await send("Runtime.enable");

  const results = [];
  for (const fileName of fixtures) {
    console.log("Browser bench", fileName);
    const { bench, cdpMaxWorkerHeapMb } = await benchmarkFileWithWorkerHeap(
      send,
      workerSessions,
      fileName,
      3,
    );
    results.push({
      fileName,
      ...bench,
      cdpMaxWorkerHeapMb,
      workerSamplePeakMb: bench?.maxWorkerPeakHeapMb ?? null,
      pageSamplePeakMb: bench?.maxPagePeakHeapMb ?? null,
    });
  }

  fs.writeFileSync(
    path.join(outDir, "browser-performance.json"),
    JSON.stringify(
      {
        chrome: version.Browser,
        measuredAt: new Date().toISOString(),
        environment: "browser-worker-cdk",
        port,
        results,
      },
      null,
      2,
    ),
  );

  proc.kill("SIGTERM");
  ws.close();
  try {
    fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // ignore
  }
  console.log("Wrote findings/round2/browser-performance.json");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});