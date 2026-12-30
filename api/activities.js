import { ACTIVITIES, activityKeysFor } from "../src/lib/activities.js";
import { CLIENT_NAME } from "./_providers/search-windows.js";

const PAGE_SIZE = 50;
const MAX_RECORDS = 1000;

const STATE_NAMES = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

async function readJson(url, headers, signal, label) {
  const response = await fetch(url, { headers: { accept: "application/json", ...headers }, signal });
  if (!response.ok) throw new Error(`${label} returned ${response.status}`);
  return response.json();
}

async function readPages(readPage) {
  const first = await readPage(0);
  const records = [...first.records];
  const total = Math.min(first.total, MAX_RECORDS);
  const offsets = [];
  for (let offset = PAGE_SIZE; offset < total; offset += PAGE_SIZE) offsets.push(offset);
  for (let index = 0; index < offsets.length; index += 4) {
    const pages = await Promise.all(offsets.slice(index, index + 4).map(readPage));
    pages.forEach((page) => records.push(...page.records));
  }
  return { records, complete: first.total <= MAX_RECORDS };
}

function fromRidb(state, signal) {
  return readPages(async (offset) => {
    const url = new URL("https://ridb.recreation.gov/api/v1/facilities");
    Object.entries({ query: "campground", activity: "9", state, limit: PAGE_SIZE, offset, full: "true" }).forEach(([name, value]) => url.searchParams.set(name, String(value)));
    const data = await readJson(url, { apikey: process.env.RIDB_API_KEY }, signal, "RIDB");
    const records = data.RECDATA || [];
    return {
      total: Number(data.METADATA?.RESULTS?.TOTAL_COUNT ?? records.length),
      records: records.map((record) => ({ id: String(record.FacilityID || ""), names: (record.ACTIVITY || []).map((activity) => activity.ActivityName) })),
    };
  });
}

function fromRecreationGov(state, signal) {
  return readPages(async (offset) => {
    const url = new URL("https://www.recreation.gov/api/search");
    url.searchParams.append("fq", "entity_type:campground");
    url.searchParams.append("fq", `state_code:${STATE_NAMES[state]}`);
    url.searchParams.set("size", String(PAGE_SIZE));
    url.searchParams.set("start", String(offset));
    const data = await readJson(url, { "user-agent": CLIENT_NAME }, signal, "Recreation.gov");
    const records = data.results || [];
    return {
      total: Number(data.total ?? records.length),
      records: records.map((record) => ({ id: String(record.entity_id || ""), names: (record.activities || []).map((activity) => activity.activity_name) })),
    };
  });
}

export default async function handler(request, response) {
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    return response.status(405).json({ error: "Method not allowed" });
  }
  const state = String(request.query?.state || "").toUpperCase();
  if (!Object.hasOwn(STATE_NAMES, state)) return response.status(400).json({ error: "Choose a U.S. state." });

  const signal = AbortSignal.timeout(50000);
  try {
    let source = "RIDB";
    let result;
    try {
      if (!process.env.RIDB_API_KEY) throw new Error("RIDB is not configured");
      result = await fromRidb(state, signal);
    } catch {
      source = "Recreation.gov";
      result = await fromRecreationGov(state, signal);
    }
    const facilities = Object.fromEntries(result.records
      .filter((record) => /^\d+$/.test(record.id))
      .map((record) => [record.id, activityKeysFor(record.names)]));
    response.setHeader("Cache-Control", "public, max-age=0, s-maxage=86400, stale-while-revalidate=604800");
    return response.status(200).json({ mode: "federal-activities", source, state, activities: ACTIVITIES.map(([value]) => value), facilities, complete: result.complete });
  } catch {
    return response.status(502).json({ error: "Activity information is temporarily unavailable." });
  }
}
