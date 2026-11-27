import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import vue from "@vitejs/plugin-vue";
import { defineConfig, type Plugin } from "vite";

const LOCAL_UPLOAD_PATH = "/localnet-upload";
const LOCAL_DOCUMENT_DIRECTORY = path.join(__dirname, "public/localnet-docs");
const HEADER_END = Buffer.from("\r\n\r\n");

/**
 * A stand-in for the storage service, on the dev server only. It answers like
 * `POST /api/v0/add` and keeps the file in public/localnet-docs, so descriptions
 * written while testing on a local validator never reach the real service.
 * seed:localnet points the upload and gateway settings here.
 */
const localDescriptionStorage = (): Plugin => ({
  name: "local-description-storage",
  apply: "serve",
  configureServer(server) {
    server.middlewares.use(LOCAL_UPLOAD_PATH, (request, response) => {
      const boundary = /boundary=(.+)$/.exec(request.headers["content-type"] ?? "")?.[1];
      if (request.method !== "POST" || !boundary) {
        response.statusCode = 400;
        response.end("Expected a multipart POST.");
        return;
      }
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        // One file per request: its bytes sit between the part headers and the closing boundary.
        const body = Buffer.concat(chunks);
        const contentStart = body.indexOf(HEADER_END) + HEADER_END.length;
        const contentEnd = body.lastIndexOf(Buffer.from(`\r\n--${boundary}`));
        if (contentStart < HEADER_END.length || contentEnd < contentStart) {
          response.statusCode = 400;
          response.end("No file in the request.");
          return;
        }
        const content = body.subarray(contentStart, contentEnd);
        const contentId = `local${createHash("sha256").update(content).digest("hex").slice(0, 40)}`;
        mkdirSync(LOCAL_DOCUMENT_DIRECTORY, { recursive: true });
        writeFileSync(path.join(LOCAL_DOCUMENT_DIRECTORY, contentId), content);
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ Name: contentId, Hash: contentId, Size: String(content.length) }));
      });
    });
  },
});

export default defineConfig({
  plugins: [vue(), localDescriptionStorage()],
  server: { port: 5183 },
  build: { target: "es2022" },
});
