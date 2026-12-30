import test from "node:test";
import assert from "node:assert/strict";
import canadaCampgroundsHandler from "../api/canada-campgrounds.js";
import usCampgroundsHandler from "../api/us-campgrounds.js";
import { addCommunityPlaces, COMMUNITY_REGIONS, communityPlaces, mergePlaces, PLACE_LISTS } from "../api/_providers/place-lists.js";
import { canadaDirectoryFallback } from "../src/data/directoryCampgrounds.js";
import { officialCheck } from "../src/lib/officialBooking.js";
import { LISTED_STATES } from "../src/lib/placeLists.js";
import { group, reasonToSkip } from "../scripts/build-overture-lists.mjs";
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

test("Nova Scotia shows its official camping parks once, with volunteer-mapped places after them", async () => {
  const { body, asked } = await call(canadaCampgroundsHandler, { source: "provincial", province: "NS", limit: "1500" }, (url) => (url.hostname !== "data.novascotia.ca" ? { features: [] } : [
    { name_full: "Five Islands Provincial Park", park_type: "Camping", the_geom: { coordinates: [-64.02, 45.39] } },
    { name_full: "Blomidon Provincial Park", park_type: "Camping", the_geom: { coordinates: [-64.35, 45.25] } },
  ]));
  const request = asked.find(({ url }) => url.hostname === "data.novascotia.ca");
  assert.equal(request.url.searchParams.get("park_type"), "Camping");
  assert.match(request.options.headers["user-agent"], /OpenCamp/);
  const official = body.facilities.filter((record) => record.officialRecord);
  assert.deepEqual(official.map(({ name, source }) => [name, source]), [["Blomidon Provincial Park", "provincial"], ["Five Islands Provincial Park", "provincial"]]);
  assert.equal(body.facilities.filter(({ name }) => /^(Blomidon|Five Islands) (Provincial|Camp)/.test(name)).length, 2);
  assert.ok(body.facilities.every((record) => record.officialRecord || record.communityMaintained));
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
  const { body, asked } = await call(canadaCampgroundsHandler, { source: "provincial", province: "NU" }, () => null);
  assert.equal(asked.length, 0);
  assert.ok(body.facilities.length > 0 && body.facilities.every((record) => record.curatedFallback));
  assert.equal(body.coverage.partial, true);
  assert.match(body.notice, /This list is partial/);
});

test("volunteer-mapped places are marked as such, and official places win", async () => {
  const { body } = await call(canadaCampgroundsHandler, { source: "all", province: "PE", limit: "1500" }, () => ({ features: [] }));
  assert.ok(body.facilities.length >= 10 && body.facilities.every((record) => record.communityMaintained && !record.officialRecord));
  assert.match(body.source, /OpenStreetMap contributors and Overture Maps Foundation/);
  assert.match(body.notice, /This list is partial.*volunteers/);

  const place = (name, latitude, longitude = -80) => ({ name, latitude, longitude });
  const joined = addCommunityPlaces([place("Test Lake Provincial Park", 45)], [
    place("Test Lake Campground", 45.05), place("Next Door Tents", 45.002), place("Test Lake Campground", 46), place("Far Camp", 45.05),
  ]);
  assert.deepEqual(joined.map(({ name, latitude }) => [name, latitude]), [["Test Lake Provincial Park", 45], ["Test Lake Campground", 46], ["Far Camp", 45.05]]);
});

// The first public release (6f1193a) showed these hand-picked places wherever no official list existed.
// Each must still be there, or its replacement under another name.
const REPLACED_BY = {
  "ca-nb-mactaquac": "Mactaquac Provincial Park Campground",
  "ca-qc-oka": "Parc National d'Oka",
  "ca-qc-mont-tremblant": "Parc National du Mont-Tremblant",
};
test("no hand-picked place from the first release is lost", async () => {
  const known = new Set(["AB", "MB", "NB", "NL", "NT", "NU", "ON", "PE", "QC", "SK", "YT"]);
  // Parks Canada's live list holds the national park examples in the other provinces.
  const federalHere = new Set(["PE", "SK", "NT", "YT"]);
  for (const province of known) {
    const { body } = await call(canadaCampgroundsHandler, { source: "provincial", province, limit: "1500" }, () => ({ features: [] }));
    const names = body.facilities.map(({ name }) => name);
    const expected = canadaDirectoryFallback.filter((record) => record.province === province && (record.source === "provincial" || federalHere.has(province)));
    for (const { id, name, parent } of expected) {
      const words = (value) => value.toLowerCase().replace(/\b(provincial|territorial|park|campgrounds?)\b/g, "").replace(/\s+/g, " ").trim();
      const found = names.some((other) => other.includes(REPLACED_BY[id] || "\0") || [words(name), words(parent)].includes(words(other)));
      assert.ok(found, `${province}: ${name} is missing`);
    }
  }
});

test("national park campgrounds fill in only where Parks Canada's list has none, and open its booking search", async () => {
  const parks = [];
  for (const region of COMMUNITY_REGIONS) parks.push(...(await communityPlaces(region)).filter(({ source }) => source === "canada-federal").map((record) => ({ ...record, province: region })));
  assert.deepEqual([...new Set(parks.map(({ province }) => province))].sort(), ["PE", "SK", "YT"]);
  assert.ok(parks.some(({ name }) => name === "Cavendish Campground"));
  for (const record of parks) {
    assert.equal(record.officialRecord, false);
    assert.equal(new URL(officialCheck(record).url).hostname, "reservation.pc.gc.ca");
  }
  for (const source of ["all", "federal", "provincial"]) {
    const { body } = await call(canadaCampgroundsHandler, { source, province: "PE", limit: "1500" }, () => ({ features: [] }));
    assert.ok(body.facilities.some(({ name }) => name === "Cavendish Campground"), source);
  }
  const newfoundland = await communityPlaces("NL");
  assert.ok(!newfoundland.some(({ name }) => /Berry Hill|Green Point|Shallow Bay/.test(name)));
});

test("every bundled OpenStreetMap record is named, placed and unique", async () => {
  for (const region of COMMUNITY_REGIONS) {
    const records = await communityPlaces(region);
    assert.equal(new Set(records.map(({ id }) => id)).size, records.length, region);
    for (const record of records) {
      assert.ok(record.name && Number.isFinite(record.latitude) && Number.isFinite(record.longitude), record.id);
      assert.ok(!record.officialUrl || /^https?:\/\//.test(record.officialUrl), record.id);
    }
  }
});

test("the Overture script leaves out pitches, private camps and unnamed or backcountry sites", () => {
  const why = (name, tags = {}, osm = "w1@1") => reasonToSkip({ name, tags, osm });
  assert.equal(why("Test Lake Campground"), "");
  assert.equal(why(null), "unnamed");
  assert.equal(why("Site 12"), "pitch");
  assert.equal(why("Test Lake #4"), "pitch");
  assert.equal(why("Test Scout Camp"), "private");
  assert.equal(why("Camp Testing"), "private");
  assert.equal(why("Test Campground", { access: "private" }), "private");
  assert.equal(why("Test Ridge", { backcountry: "yes" }), "backcountry");
  assert.equal(why("Test Campground (closed)"), "closed");
  assert.equal(why("Test Campground", {}, "n1@1"), "unclear");
  const row = (id, name, lat, weight) => ({ id, name, lat, lng: -80, website: "", weight });
  assert.deepEqual(group([row("a", "Test Lake Campground", 45, 3), row("b", "Test Lake", 45.01, 1), row("c", "Other Campground", 45.03, 1)]).map(({ id }) => id), ["c", "a"]);
});

test("a list that fails is reported and cached only briefly", async () => {
  const canada = await call(canadaCampgroundsHandler, { source: "provincial", province: "NS" }, () => null);
  assert.match(canada.body.warnings.join(" "), /Nova Scotia list didn't load/);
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
