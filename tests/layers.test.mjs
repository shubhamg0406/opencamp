import assert from "node:assert/strict";
import test from "node:test";
import activitiesHandler from "../api/activities.js";
import layersHandler from "../api/map-layers.js";
import { activityKeysFor, activityMatch } from "../src/lib/activities.js";
import { AREAS, areaBySlug, campgroundsNear } from "../src/lib/areas.js";
import { gridBounds } from "../src/lib/mapLayers.js";

async function get(handler, query, reply) {
  const previousFetch = globalThis.fetch;
  const previousKey = process.env.RIDB_API_KEY;
  delete process.env.RIDB_API_KEY;
  const calls = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    calls.push(url);
    const body = reply(url);
    return body ? Response.json(body) : Response.json({}, { status: 503 });
  };
  const response = {
    headers: {}, setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; },
  };
  try {
    await handler({ method: "GET", query }, response);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey !== undefined) process.env.RIDB_API_KEY = previousKey;
  }
  return { ...response, calls };
}

test("the wildfire layer combines sources and names any that is missing", async () => {
  const result = await get(layersHandler, { layer: "fires" }, (url) => {
    if (url.pathname.includes("WFIGS")) return { features: [{ attributes: { OBJECTID: 1, IncidentName: "Oak", IncidentSize: 100, PercentContained: 40, POOState: "US-CA" }, geometry: { x: -120, y: 38 } }] };
    if (url.pathname.includes("BCWS")) return { features: [{ attributes: { OBJECTID: 2, GEOGRAPHIC_DESCRIPTION: "Sand Lake ", CURRENT_SIZE: 3, FIRE_STATUS: "Under Control", FIRE_URL: "javascript:alert(1)" }, geometry: { x: -128, y: 54 } }, { attributes: {}, geometry: {} }] };
    return null;
  });
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body.records.map((record) => record.name), ["Oak fire", "Sand Lake fire"]);
  assert.equal(Math.round(result.body.records[0].hectares), 40);
  assert.equal(result.body.records[1].url, "");
  assert.deepEqual(result.body.missing, ["Rest of Canada"]);
  assert.match(result.headers["Cache-Control"], /s-maxage=120/);
  assert.equal((await get(layersHandler, { layer: "fires" }, () => null)).statusCode, 502);
});

test("the charger layer needs a small area and asks for public, working stations", async () => {
  for (const bounds of ["", "a,b,c,d", "-180,0,0,80", "-120,40,-121,41", ",,,"]) {
    const refused = await get(layersHandler, { layer: "ev", bounds }, () => ({}));
    assert.equal(refused.statusCode, 400);
    assert.equal(refused.calls.length, 0);
  }
  const result = await get(layersHandler, { layer: "ev", bounds: "-123,47,-121,48" }, () => ({
    exceededTransferLimit: true,
    features: [{ attributes: { id: 9, station_name: "Plaza", city: "Seattle", state: "WA", ev_dc_fast_num: 4, ev_level2_evse_num: null }, geometry: { x: -122, y: 47.5 } }],
  }));
  assert.equal(result.body.limited, true);
  assert.equal(result.body.records[0].fastPorts, 4);
  assert.match(result.calls[0].searchParams.get("where"), /access_code='public'/);
});

test("nearby map views share one cached charger request", () => {
  assert.deepEqual(gridBounds({ west: -122.4, south: 47.2, east: -121.6, north: 47.9 }), { west: -123, south: 47, east: -121, north: 48 });
});

test("activity filtering keeps places whose activities are not published", () => {
  const facilities = { 10: ["hiking"], 11: ["fishing"] };
  assert.equal(activityMatch({ id: "map-federal-ridb-10" }, "hiking", facilities), "yes");
  assert.equal(activityMatch({ provider: "recreation-gov", facilityId: 11 }, "hiking", facilities), "no");
  assert.equal(activityMatch({ id: "map-bc-parks-bc-parks-3" }, "hiking", facilities), "unknown");
  assert.equal(activityMatch({ provider: "reserve-california", facilityId: "10" }, "hiking", facilities), "unknown");
  assert.equal(activityMatch({ id: "x" }, "", null), "yes");
  assert.deepEqual(activityKeysFor(["Swimming Site", "Mountain Biking", "Cross Country Skiing"]), ["swimming", "biking", "winter"]);
});

test("activities are read page by page for one state", async () => {
  const result = await get(activitiesHandler, { state: "WA" }, (url) => ({
    total: 60,
    results: [{ entity_id: String(100 + Number(url.searchParams.get("start"))), activities: [{ activity_name: "Hiking" }] }],
  }));
  assert.deepEqual(result.body.facilities, { 100: ["hiking"], 150: ["hiking"] });
  assert.equal((await get(activitiesHandler, { state: "BC" }, () => ({}))).statusCode, 400);
  assert.equal((await get(activitiesHandler, { state: "constructor" }, () => ({}))).statusCode, 400);
});

test("area pages have unique addresses and sort campgrounds by distance", () => {
  assert.equal(new Set(AREAS.map((area) => area.slug)).size, AREAS.length);
  assert.ok(AREAS.some((area) => area.regions.some(([country]) => country === "CA")));
  AREAS.forEach((area) => {
    assert.match(area.slug, /^[a-z-]+$/);
    assert.ok(area.about.length > 40);
  });
  const area = areaBySlug("banff");
  const near = campgroundsNear(area, [
    { id: "far", latitude: 49.2, longitude: -123.1 },
    { id: "b", latitude: area.lat + 0.3, longitude: area.lng },
    { id: "a", latitude: area.lat, longitude: area.lng },
    { id: "none" },
  ]);
  assert.deepEqual(near.map((record) => record.id), ["a", "b"]);
  assert.equal(areaBySlug("nowhere"), null);
});
