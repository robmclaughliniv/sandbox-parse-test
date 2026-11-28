import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { default as WebSocket } from "ws";

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.PORT ?? 5175);
const findingsDir = path.join(rootDir, "findings");

async function main() {
  const chrome =
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const userDataDir = fs.mkdtempSync(path.join(rootDir, ".chrome-spike-"));
  const proc = spawn(chrome, [
    `--user-data-dir=${userDataDir}`,
    "--enable-precise-memory-info",
    "--headless=new",
    "--remote-debugging-port=9223",
    "--disable-gpu",
    `http://localhost:${port}/`,
  ], { stdio: "ignore" });

  await new Promise((r) => setTimeout(r, 2500));
  const targets = await (await fetch("http://127.0.0.1:9223/json/list")).json();
  const page = targets.find((t) => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.once("open", res);
    ws.once("error", rej);
  });
  let id = 0;
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const myId = ++id;
      const onMsg = (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.id === myId) {
          ws.off("message", onMsg);
          if (msg.error) {
            reject(new Error(msg.error.message));
          } else {
            resolve(msg.result);
          }
        }
      };
      ws.on("message", onMsg);
      ws.send(JSON.stringify({ id: myId, method, params }));
    });

  await send("Runtime.enable");
  const version = await (await fetch("http://127.0.0.1:9223/json/version")).json();

  const bench = await send("Runtime.evaluate", {
    expression: "window.__spike.benchmark269(3)",
    awaitPromise: true,
    returnByValue: true,
  });

  const mem = await send("Runtime.evaluate", {
    expression:
      "performance.memory ? { usedMb: performance.memory.usedJSHeapSize/1048576, limitMb: performance.memory.jsHeapSizeLimit/1048576 } : null",
    returnByValue: true,
  });

  const heap = await send("HeapProfiler.getHeapUsage").catch(() => null);

  fs.mkdirSync(findingsDir, { recursive: true });
  fs.writeFileSync(
    path.join(findingsDir, "heap-269.json"),
    JSON.stringify(
      {
        chrome: version.Browser,
        ...(bench.result?.value ?? {}),
        performanceMemory: mem.result?.value,
        heapProfiler: heap,
        environment: "browser-worker",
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
    // ignore profile cleanup races
  }
  console.log(JSON.stringify(bench.result?.value, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});