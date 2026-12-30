import { fetchBcParks } from "./_providers/bc-parks-places.js";
import { fetchParksCanadaPlaces } from "./_providers/parks-canada-places.js";

const RIDB_ENDPOINT = "https://ridb.recreation.gov/api/v1/facilities";
const RIDB_PAGE_SIZE = 50;
const RIDB_BATCH_SIZE = 12;
const RIDB_MAX_RECORDS = 5000;

const US_STATES = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
]);
const CANADIAN_REGIONS = new Set(["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"]);

function safeExternalUrl(value, fallback) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : fallback;
  } catch {
    return fallback;
  }
}

function normalizeRidbFacility(facility, requestedState = "") {
  const latitude = Number(facility.FacilityLatitude);
  const longitude = Number(facility.FacilityLongitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  const id = String(facility.FacilityID || "").trim();
  const name = String(facility.FacilityName || "").trim();
  if (!id || !name) return null;
  const searchUrl = `https://www.recreation.gov/search?q=${encodeURIComponent(name)}`;
  return {
    id: `ridb-${id}`,
    name,
    parent: facility.FacilityTypeDescription || "Federal campground",
    region: requestedState || "United States",
    state: requestedState,
    latitude,
    longitude,
    organization: "Recreation.gov / RIDB",
    source: "federal",
    officialUrl: safeExternalUrl(facility.FacilityReservationURL, searchUrl),
    reservable: Boolean(facility.Reservable),
    officialRecord: true,
  };
}

function ridbUrl(offset, state) {
  const url = new URL(RIDB_ENDPOINT);
  url.searchParams.set("query", "campground");
  url.searchParams.set("activity", "9");
  url.searchParams.set("limit", String(RIDB_PAGE_SIZE));
  url.searchParams.set("offset", String(offset));
  url.searchParams.set("full", "false");
  if (state) url.searchParams.set("state", state);
  return url;
}

async function fetchRidbPage(apiKey, offset, state, signal) {
  const upstream = await fetch(ridbUrl(offset, state), {
    headers: { apikey: apiKey, accept: "application/json" },
    signal,
  });
  if (!upstream.ok) throw new Error(`RIDB returned ${upstream.status} at offset ${offset}`);
  return upstream.json();
}

async function fetchRidbMap(apiKey, state, signal) {
  if (!apiKey) return { records: [], total: 0, warnings: ["RIDB_API_KEY is not configured."] };
  const first = await fetchRidbPage(apiKey, 0, state, signal);
  const firstRecords = first.RECDATA || [];
  const resultMetadata = first.METADATA?.RESULTS || {};
  const total = Number(resultMetadata.TOTAL_COUNT ?? resultMetadata.total_count ?? firstRecords.length) || firstRecords.length;
  const cappedTotal = Math.min(total, RIDB_MAX_RECORDS);
  const offsets = [];
  for (let offset = RIDB_PAGE_SIZE; offset < cappedTotal; offset += RIDB_PAGE_SIZE) offsets.push(offset);
  const records = [...firstRecords];
  const warnings = [];

  for (let index = 0; index < offsets.length; index += RIDB_BATCH_SIZE) {
    if (signal.aborted) break;
    const batch = offsets.slice(index, index + RIDB_BATCH_SIZE);
    const settled = await Promise.allSettled(batch.map((offset) => fetchRidbPage(apiKey, offset, state, signal)));
    settled.forEach((result) => {
      if (result.status === "fulfilled") records.push(...(result.value.RECDATA || []));
      else if (result.reason?.name !== "AbortError") warnings.push(result.reason?.message || "A RIDB page was unavailable.");
    });
  }

  if (signal.aborted) warnings.push("The federal map refresh reached its time budget; cached or partial records are shown.");
  if (total > RIDB_MAX_RECORDS) warnings.push(`The federal map response is capped at ${RIDB_MAX_RECORDS.toLocaleString()} records.`);
  const unique = new Map();
  records.forEach((facility) => {
    const normalized = normalizeRidbFacility(facility, state);
    if (normalized) unique.set(normalized.id, normalized);
  });
  return { records: [...unique.values()], total, warnings };
}

async function fetchParksCanada(region, signal) {
  return (await fetchParksCanadaPlaces(signal))
    .filter((place) => !region || place.province === region)
    .map(({ province, sites, ...place }) => ({
      ...place,
      parent: "Parks Canada campground",
      region: province,
      state: province,
      organization: "Parks Canada",
      source: "canada-federal",
      reservable: null,
      officialRecord: true,
    }));
}

export default async function handler(request, response) {
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    return response.status(405).json({ error: "Method not allowed" });
  }

  const country = ["all", "US", "CA"].includes(String(request.query?.country)) ? String(request.query.country) : "all";
  const region = String(request.query?.region || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2);
  const usRegion = country === "US" && US_STATES.has(region) ? region : "";
  const canadaRegion = country === "CA" && CANADIAN_REGIONS.has(region) ? region : "";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 52000);

  try {
    const tasks = [];
    if (country !== "CA") tasks.push(fetchRidbMap(process.env.RIDB_API_KEY, usRegion, controller.signal).then((result) => ({ kind: "ridb", ...result })));
    if (country !== "US") tasks.push(fetchParksCanada(canadaRegion, controller.signal).then((records) => ({ kind: "parks-canada", records, total: records.length, warnings: [] })));
    if (country !== "US" && (!canadaRegion || canadaRegion === "BC")) tasks.push(fetchBcParks(controller.signal).then((result) => ({ kind: "bc-parks", ...result, warnings: [] })));
    const settled = await Promise.allSettled(tasks);
    const facilities = settled.flatMap((result) => result.status === "fulfilled" ? result.value.records : []);
    const warnings = [
      ...settled.flatMap((result) => result.status === "fulfilled" ? result.value.warnings : [result.reason?.message || "A map source was unavailable."]),
    ];
    const ridbResult = settled.find((result) => result.status === "fulfilled" && result.value.kind === "ridb");
    const parksResult = settled.find((result) => result.status === "fulfilled" && result.value.kind === "parks-canada");
    const bcParksResult = settled.find((result) => result.status === "fulfilled" && result.value.kind === "bc-parks");
    response.setHeader("Cache-Control", "public, max-age=0, s-maxage=86400, stale-while-revalidate=604800");
    return response.status(200).json({
      mode: warnings.length ? "partial-official-map" : "official-map",
      facilities,
      coverage: {
        ridbAvailable: ridbResult?.value.total || 0,
        ridbMapped: ridbResult?.value.records.length || 0,
        parksCanadaMapped: parksResult?.value.records.length || 0,
        bcParksAvailable: bcParksResult?.value.total || 0,
        bcParksMapped: bcParksResult?.value.records.length || 0,
      },
      warnings: [...new Set(warnings)],
      notice: "Map points are official campground directory records from Recreation.gov RIDB, Parks Canada, and BC Parks. A marker identifies a place only; it does not indicate current campsite availability.",
    });
  } finally {
    clearTimeout(timeout);
  }
}
