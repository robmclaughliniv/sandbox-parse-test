import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";
import { defineConfig } from "vite";

const root = path.resolve(import.meta.dirname);
const fixturesDir = path.join(root, "fixtures");
const findingsDir = path.join(root, "findings");

function spikeDevPlugin(): Plugin {
  return {
    name: "sav-spike-dev",
    configureServer(server) {
      server.middlewares.use("/fixtures", (req, res, next) => {
        if (!req.url) {
          next();
          return;
        }
        const name = decodeURIComponent(req.url.replace(/^\//, "").split("?")[0]);
        if (!name || name.includes("..")) {
          res.statusCode = 400;
          res.end("bad path");
          return;
        }
        const filePath = path.join(fixturesDir, name);
        if (!fs.existsSync(filePath)) {
          next();
          return;
        }
        res.setHeader("Content-Type", "application/octet-stream");
        fs.createReadStream(filePath).pipe(res);
      });

      server.middlewares.use("/api/findings", (req, res) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end("POST only");
          return;
        }
        const chunks: Buffer[] = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
          try {
            const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
              relativePath: string;
              data: unknown;
            };
            const rel = body.relativePath.replace(/\.\./g, "");
            const outPath = path.join(findingsDir, rel);
            fs.mkdirSync(path.dirname(outPath), { recursive: true });
            fs.writeFileSync(
              outPath,
              typeof body.data === "string"
                ? body.data
                : JSON.stringify(body.data, null, 2),
            );
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ok: true, path: outPath }));
          } catch (e) {
            res.statusCode = 400;
            res.end(String(e));
          }
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [spikeDevPlugin()],
  worker: {
    format: "es",
  },
  server: {
    port: 5173,
  },
});