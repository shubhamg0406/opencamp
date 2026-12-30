#!/usr/bin/env node
// Mirrors the built client to the dist/ root so any plain static server can serve
// `dist` directly. Vercel (outputDirectory: dist/client) and the Sites packaging
// (dist/client, dist/server, dist/.openai) keep using their own folders untouched.
import { cpSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const client = path.join(dist, "client");

if (!existsSync(path.join(client, "index.html"))) {
  throw new Error("Missing static preview input: " + path.join(client, "index.html"));
}

for (const entry of readdirSync(client)) {
  cpSync(path.join(client, entry), path.join(dist, entry), { recursive: true });
}

console.log("Prepared static preview: dist/index.html mirrors dist/client");
