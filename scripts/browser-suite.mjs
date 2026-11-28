/**
 * Headless Chrome benchmark via CDP (--enable-precise-memory-info).
 * Requires: npm run dev already running (set PORT).
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { default as WebSocket } from "ws";

const root = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.join(root, "..");
const port = Number(process.env.PORT ?? 5173);
const findingsDir = path.join(rootDir, "findings");

function findChrome() {
  const candidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      return c;
    }
  }
  throw new Error("Google Chrome not found");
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
  throw new Error("Dev server did not start");
}

async function connectCdp(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });
  let id = 0;
  const pending = new Map();
  ws.on("message", (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const myId = ++id;
      pending.set(myId, (msg) => {
        if (msg.error) {
          reject(new Error(msg.error.message));
        } else {
          resolve(msg.result);
        }
      });
      ws.send(JSON.stringify({ id: myId, method, params }));
    });
  return { ws, send };
}

async function evalPage(send, expression) {
  const result = await send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  return result.result?.value;
}

async function main() {
  fs.mkdirSync(findingsDir, { recursive: true });
  await waitForServer();
  const chrome = findChrome();
  const userDataDir = fs.mkdtempSync(path.join(rootDir, ".chrome-spike-"));
  const chromeProc = spawn(
    chrome,
    [
      `--user-data-dir=${userDataDir}`,
      "--enable-precise-memory-info",
      "--headless=new",
      `--remote-debugging-port=9222`,
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      `http://localhost:${port}/`,
    ],
    { stdio: "ignore" },
  );

  await new Promise((r) => setTimeout(r, 2000));
  const version = await (await fetch("http://127.0.0.1:9222/json/version")).json();
  const targets = await (await fetch("http://127.0.0.1:9222/json/list")).json();
  const page = targets.find((t) => t.type === "page" && t.url.includes(String(port)));
  if (!page?.webSocketDebuggerUrl) {
    throw new Error("No CDP page target");
  }

  const { ws, send } = await connectCdp(page.webSocketDebuggerUrl);
  await send("Runtime.enable");
  await send("Performance.enable");

  await evalPage(send, `document.getElementById('run-269-thrice').click()`);

  let tableText = "";
  for (let i = 0; i < 180; i++) {
    tableText = await evalPage(
      send,
      `document.querySelector('#results table')?.innerText ?? ''`,
    );
    if (tableText.includes("269.sav run 3")) {
      break;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }

  const mem = await evalPage(
    send,
    `performance.memory ? { usedMb: performance.memory.usedJSHeapSize/1048576, limitMb: performance.memory.jsHeapSizeLimit/1048576 } : null`,
  );
  const heapUsage = await send("HeapProfiler.getHeapUsage").catch(() => null);

  fs.writeFileSync(path.join(findingsDir, "browser-269-table.txt"), tableText);
  fs.writeFileSync(
    path.join(findingsDir, "browser-env.json"),
    JSON.stringify(
      {
        chrome: version.Browser,
        userAgent: version["User-Agent"],
        performanceMemory: mem,
        heapProfiler: heapUsage,
        measuredAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );

  await evalPage(send, `document.getElementById('run-suite').click()`);
  for (let i = 0; i < 300; i++) {
    const rows = await evalPage(
      send,
      `document.querySelectorAll('#results table tbody tr').length`,
    );
    if (rows >= 11) {
      break;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  const fullTable = await evalPage(send, `document.querySelector('#results')?.innerText ?? ''`);
  fs.writeFileSync(path.join(findingsDir, "browser-suite-table.txt"), fullTable);

  chromeProc.kill("SIGTERM");
  ws.close();
  fs.rmSync(userDataDir, { recursive: true, force: true });
  console.log("Browser bench done");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});