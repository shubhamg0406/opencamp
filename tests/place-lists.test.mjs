import test from "node:test";
import assert from "node:assert/strict";
import canadaCampgroundsHandler from "../api/canada-campgrounds.js";
import usCampgroundsHandler from "../api/us-campgrounds.js";
import { mergePlaces, PLACE_LISTS } from "../api/_providers/place-lists.js";
import { LISTED_STATES } from "../src/lib/placeLists.js";
import { quebecRecords } from "../scripts/build-quebec-list.mjs";

const DEAD_HOSTS = /overpass/i;

async function call(handler, query, answer) {
  const previousFetch = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url, options = {}) => {
    asked.push({ url: new URL(String(url)), options });
    assert.doesNotMatch(String(url), DEAD_HOSTS);
    const body = answer(new URL(String(url)));
    return body ? { ok: true, status: 200, json: async () => body } : { ok: false, status: 503, json: async () => ({}) };
  };
  try {
    const response = { headers: {}, setHeader(name, value) { this.headers[name] = value; }, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
    await handler({ method: "GET", query }, response);
    return { ...response, asked };
  } finally {
    globalThis.fetch = previousFetch;
  }
}

test("the screens and the server agree on which states have a list", () => {
  const provinces = new Set(["BC", "NS", "QC"]);
  assert.deepEqual(new Set(PLACE_LISTS.map(({ region }) => region).filter((region) => !provinces.has(region))), LISTED_STATES);
});

test("Nova Scotia shows its official camping parks and no hand-picked examples", async () => {
  const { body, asked } = await call(canadaCampgroundsHandler, { source: "provincial", province: "NS" }, () => [
    { name_full: "Five Islands Provincial Park", park_type: "Camping", the_geom: { coordinates: [-64.02, 45.39] } },
    { name_full: "Blomidon Provincial Park", park_type: "Camping", the_geom: { coordinates: [-64.35, 45.25] } },
  ]);
  assert.equal(asked[0].url.searchParams.get("park_type"), "Camping");
  assert.match(asked[0].options.headers["user-agent"], /OpenCamp/);
  assert.deepEqual(body.facilities.map(({ name }) => name), ["Blomidon Provincial Park", "Five Islands Provincial Park"]);
  assert.ok(body.facilities.every((record) => record.officialRecord && record.source === "provincial" && !record.curatedFallback));
});

test("Quebec comes from its saved list, with private campgrounds marked as such", async () => {
  const { body, asked } = await call(canadaCampgroundsHandler, { source: "provincial", province: "QC", limit: "1500" }, () => null);
  assert.equal(asked.length, 0, "nothing is fetched on a visit");
  assert.equal(body.facilities.length, body.pagination.total, "the whole list fits in one answer");
  assert.ok(body.facilities.length > 900 && body.facilities.every((record) => record.officialRecord && !record.curatedFallback));
  const oka = body.facilities.find(({ name }) => name === "Parc National d'Oka");
  assert.deepEqual([oka.source, oka.organization], ["provincial", "Sépaq"]);
  assert.ok(body.facilities.some(({ source }) => source === "other"));
  assert.ok(body.facilities.every(({ officialUrl }) => !officialUrl || /^https?:\/\//.test(officialUrl)));
  assert.match(body.notice, /Quebec tourism ministry/);
});

test("the Quebec script reads quoted fields, tidies names and skips cabins and bad links", () => {
  const rows = quebecRecords([
    "IdentifiantUnique;NomEtablissement;Municipalite;Latitude;Longitude;SiteInternet;NombreSitesACamper",
    'A1;"CAMPING ""LE TEST""; DE L\'ÎLE - SÉPAQ";Testville;47.1; -71.2;http://sepaq.com/x;12',
    "A2;CABINES D'ESSAI;Testville;47.1; -71.2;;0",
    "A3;CAMPING RV DU LAC;Testville;47.2; -71.3;819 555-0100;4",
    "A3;CAMPING RV DU LAC;Testville;47.2; -71.3;819 555-0100;4",
  ].join("\n"));
  assert.deepEqual(rows.map(({ name, website, sepaq }) => [name, website, sepaq]), [
    ["Camping \"le Test\"; de l'Île", "https://www.sepaq.com/x", true],
    ["Camping RV du Lac", "", false],
  ]);
});

test("a province with no list makes no request and says its list is partial", async () => {
  const { body, asked } = await call(canadaCampgroundsHandler, { source: "provincial", province: "ON" }, () => null);
  assert.equal(asked.length, 0);
  assert.ok(body.facilities.length > 0 && body.facilities.every((record) => record.curatedFallback));
  assert.equal(body.coverage.partial, true);
  assert.match(body.notice, /This list is partial/);
});

test("a list that fails is reported and cached only briefly", async () => {
  const canada = await call(canadaCampgroundsHandler, { source: "provincial", province: "NS" }, () => null);
  assert.match(canada.body.warnings[0], /Nova Scotia list didn't load/);
  assert.match(canada.headers["Cache-Control"], /s-maxage=900/);
  const michigan = await call(usCampgroundsHandler, { source: "state", state: "MI" }, () => null);
  assert.equal(michigan.body.mode, "partial-open-data");
  assert.equal(michigan.body.facilities.length, 0);
  assert.match(michigan.body.warnings[0], /didn't load/);
});

test("Washington groups campsites into parks and drops one-site misspellings", async () => {
  const park = (ParkName, sites) => ({ attributes: { ParkName, sites }, aggregateGeometries: { center: { x: -122.6, y: 48.4 } } });
  const { body, asked } = await call(usCampgroundsHandler, { source: "state", state: "WA" }, () => ({ features: [park("Deception Pass", 311), park("Rainbow Falls", 52), park("Ranbow Falls", 1), park("Beebe Bridge", 46)] }));
  assert.equal(asked[0].url.searchParams.get("groupByFieldsForStatistics"), "ParkName");
  assert.deepEqual(body.facilities.map(({ name }) => name), ["Deception Pass State Park", "Rainbow Falls State Park"]);
  assert.equal(body.facilities[0].state, "WA");
});

test("Michigan keeps campgrounds, drops lodgings and doesn't repeat a park beside its campgrounds", async () => {
  const row = (ID, Title, LocationTypeTags, OvernightTags, page) => ({ attributes: { ID, Title, LocationTypeTags, OvernightTags, PrimaryCTA: `https://www.michigan.gov/recsearch/parks/${page}`, Latitude: 44, Longitude: -86 } });
  const { body } = await call(usCampgroundsHandler, { source: "state", state: "MI" }, () => ({ features: [
    row("1", "Ludington Pines Modern Campground", "State park campground", "Modern campground", "ludington#camp"),
    row("2", "Ludington State Park", "State park", "Modern campground", "ludington"),
    row("3", "Holly Deluxe Camper Cabins", "State park campground", "Tiny house, Overnight lodging", "holly#camp"),
    row("4", "Ionia State Recreation Area", "State park", "Modern campground", "ionia"),
    row("5", "Trout Lake State Forest Campground", "State forest campground", "Rustic sites", "troutlake"),
  ] }));
  assert.deepEqual(body.facilities.map(({ name }) => name), ["Ionia State Recreation Area", "Ludington Pines Modern Campground", "Trout Lake State Forest Campground"]);
});

test("a state with no list says so and asks nobody", async () => {
  for (const state of ["WI", "MD", "OR"]) {
    const { body, asked } = await call(usCampgroundsHandler, { source: "state", state }, () => null);
    assert.equal(asked.length, 0);
    assert.equal(body.hasList, false);
    assert.match(body.notice, /no official list/);
  }
});

test("a later list can't repeat a place an earlier one has, but same-named places far apart stay", () => {
  const place = (name, latitude, longitude) => ({ name, latitude, longitude });
  const merged = mergePlaces([
    [place("Five Islands Provincial Park", 45.39, -64.02), place("Sunset Park", 44, -64)],
    [place("Five Islands Campground", 45.4, -64.03), place("Sunset Campground", 46, -61), place("Five Islands Campground")],
  ]);
  assert.deepEqual(merged.map(({ name }) => name), ["Five Islands Provincial Park", "Sunset Park", "Sunset Campground"]);
});
