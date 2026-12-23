#!/usr/bin/env node
// Clean local static preview server for TrackVocal's built `dist/` export.
// Supports trailing-slash directory indexes, Range requests for audio playback,
// and proper MIME types for all web, font, audio, and WASM assets.
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import http from "node:http";
import path from "node:path";

const args = process.argv.slice(2);
const portIdx = args.indexOf("--port");
const PORT = Number(portIdx >= 0 ? args[portIdx + 1] : process.env.PORT || 4188);
const HOST = "127.0.0.1";
const DIST_ROOT = path.resolve(process.cwd(), "dist");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".woff2": "font/woff2",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".wasm": "application/wasm",
  ".bin": "application/octet-stream",
};

async function resolveFile(pathname) {
  let clean = decodeURIComponent(pathname).split("?")[0];
  if (clean.includes("\0")) return null;
  const candidate = path.resolve(DIST_ROOT, "." + clean);
  if (!candidate.startsWith(DIST_ROOT)) return null;

  try {
    const info = await stat(candidate);
    if (info.isDirectory()) {
      const idx = path.join(candidate, "index.html");
      const idxInfo = await stat(idx);
      if (idxInfo.isFile()) return { file: idx, size: idxInfo.size };
    } else if (info.isFile()) {
      return { file: candidate, size: info.size };
    }
  } catch {
    // Try trailing-slash index or .html fallback
    try {
      const idx = path.join(candidate, "index.html");
      const idxInfo = await stat(idx);
      if (idxInfo.isFile()) return { file: idx, size: idxInfo.size };
    } catch { /* miss */ }
  }
  return null;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${HOST}:${PORT}`);
  if (url.pathname === "/api/auth/config") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ sign_in_ready: false }));
    return;
  }
  if (url.pathname === "/api/plans") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ checkout: false, enforce: false }));
    return;
  }
  const hit = await resolveFile(url.pathname);
  if (!hit) {
    const notFound = await resolveFile("/404.html");
    res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
    if (notFound) createReadStream(notFound.file).pipe(res);
    else res.end("Not Found");
    return;
  }

  const ext = path.extname(hit.file).toLowerCase();
  const contentType = MIME[ext] || "application/octet-stream";
  const range = req.headers.range;

  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(hit.size - 1, Number(match[2])) : hit.size - 1;
      if (start <= end && start < hit.size) {
        res.writeHead(206, {
          "Content-Type": contentType,
          "Content-Range": `bytes ${start}-${end}/${hit.size}`,
          "Accept-Ranges": "bytes",
          "Content-Length": String(end - start + 1),
        });
        if (req.method === "HEAD") res.end();
        else createReadStream(hit.file, { start, end }).pipe(res);
        return;
      }
    }
  }

  res.writeHead(200, {
    "Content-Type": contentType,
    "Content-Length": String(hit.size),
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-cache",
  });
  if (req.method === "HEAD") res.end();
  else createReadStream(hit.file).pipe(res);
});

server.listen(PORT, HOST, () => {
  console.log(`TrackVocal local preview serving ${DIST_ROOT} at http://${HOST}:${PORT}/`);
});
