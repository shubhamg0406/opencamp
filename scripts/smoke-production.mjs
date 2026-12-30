#!/usr/bin/env node

const baseUrl = String(process.argv[2] || process.env.OPENCAMP_PRODUCTION_URL || "").replace(/\/$/, "");

if (!/^https:\/\//.test(baseUrl)) {
  throw new Error("Pass the production HTTPS URL, for example: npm run test:production -- https://opencamp.vercel.app");
}

async function expectJson(path, validate) {
  const response = await fetch(`${baseUrl}${path}`, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`${path} returned ${response.status}`);
  const body = await response.json();
  validate(body);
  console.log(`✓ ${path}`);
}

const page = await fetch(`${baseUrl}/?view=map`);
if (!page.ok || !(await page.text()).includes('<div id="root">')) throw new Error("The production app shell did not load.");
console.log("✓ app shell and SPA rewrite");

await expectJson("/api/status", (body) => {
  if (body.deployment?.platform !== "vercel") throw new Error("Status does not report a Vercel deployment.");
  if (body.integrations?.ridb !== true) throw new Error("RIDB_API_KEY is not active in production.");
  if (body.costs?.requiredPaidServices !== 0) throw new Error("Production is not reporting zero required paid services.");
});

await expectJson("/api/campgrounds?state=UT&limit=1", (body) => {
  if (body.mode !== "official-metadata" || !body.facilities?.length) throw new Error("Official RIDB metadata is unavailable.");
});

await expectJson("/api/map-campgrounds?country=US&region=CA", (body) => {
  if (!body.mode?.includes("official-map") || Number(body.coverage?.ridbMapped || 0) < 50) throw new Error("The federal campground map index is too sparse.");
  if (body.facilities?.some((record) => !Number.isFinite(record.latitude) || !Number.isFinite(record.longitude))) throw new Error("The federal map contains invalid coordinates.");
  if (!/does not indicate current campsite availability/i.test(body.notice || "")) throw new Error("The map availability boundary is missing.");
});

for (const state of ["WA", "MI"]) {
  await expectJson(`/api/us-campgrounds?source=state&state=${state}&limit=1`, (body) => {
    if (body.pagination?.total < 50) throw new Error(`The ${state} state park list is unavailable or too short.`);
    if (!/may not be complete/i.test(body.notice || "")) throw new Error("The state list's coverage note is missing.");
  });
}

await expectJson("/api/canada-campgrounds?source=provincial&province=NS&limit=500", (body) => {
  if (body.pagination?.total < 10 || !body.facilities?.some((record) => record.officialRecord)) throw new Error("The Nova Scotia list is unavailable.");
});

await expectJson("/api/canada-campgrounds?source=provincial&province=QC&limit=1", (body) => {
  if (!(body.pagination?.total > 900)) throw new Error("The Quebec list is missing.");
});

await expectJson("/api/canada-campgrounds?source=provincial&province=ON&limit=1", (body) => {
  if (!(body.pagination?.total > 100)) throw new Error("The OpenStreetMap list for Ontario is missing.");
});

await expectJson("/api/canada-campgrounds?source=federal&limit=1", (body) => {
  if (!body.facilities?.length || !body.facilities.every((record) => record.officialRecord)) throw new Error("Official Parks Canada data is unavailable.");
  const coverageCounts = body.coverage?.curatedProvincialCounts || {};
  const provinces = ["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"];
  if (provinces.some((province) => Number(coverageCounts[province] || 0) < 1)) throw new Error("The bundled provincial and territorial coverage has a regional gap.");
});

await expectJson("/api/canada-campgrounds?source=provincial&province=BC&limit=1500", (body) => {
  if (!body.facilities?.length || !body.facilities.some((record) => record.officialRecord) || body.facilities.some((record) => record.province !== "BC")) throw new Error("The provincial campground directory is unavailable.");
  if (body.coverage?.partial !== true) throw new Error("The provincial coverage disclosure is missing.");
});

await expectJson("/api/weather?latitude=49.2827&longitude=-123.1207", (body) => {
  if (body.mode !== "live-forecast" || body.source !== "Open-Meteo") throw new Error("Live weather is unavailable.");
});

console.log(`Production smoke test passed: ${baseUrl}`);
