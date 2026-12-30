import { provinceForPoint } from "../api/_providers/parks-canada-places.js";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import campgroundsHandler from "../api/campgrounds.js";
import canadaCampgroundsHandler from "../api/canada-campgrounds.js";
import goingToCampGatewayHandler from "../api/going-to-camp-gateway.js";
import liveAvailabilityHandler from "../api/live-availability.js";
import mapCampgroundsHandler from "../api/map-campgrounds.js";
import statusHandler from "../api/status.js";
import usCampgroundsHandler from "../api/us-campgrounds.js";
import weatherHandler from "../api/weather.js";
import { clearGoingToCampCache } from "../api/_providers/going-to-camp.js";
import { clearRecreationGovCache, recreationGovInternals, scanRecreationGov } from "../api/_providers/recreation-gov.js";
import { clearUseDirectCache } from "../api/_providers/use-direct.js";
import { campingGuides } from "../src/data/guides.js";
import { campgrounds } from "../src/data/campgrounds.js";
import { canadaDirectoryFallback } from "../src/data/directoryCampgrounds.js";
import { tripPresets } from "../src/data/trips.js";
import { openingLabelToUtc, planningDateBounds, windowMatchesPreferences } from "../src/lib/availability.js";
import { distanceMiles, nearbyCampgrounds, summarizeSignalReports } from "../src/lib/community.js";
import { normalizeForecast, openMeteoForecastUrl, weatherKind, weatherLabel } from "../src/lib/weather.js";
import { fetchLiveAvailabilityPages } from "../src/lib/liveAvailability.js";
import { availabilityHistoryInternals, reconcileAvailabilityHistory } from "../src/lib/availabilityHistory.js";
import { explainScanWarning,
  describeOpeningSites,
  fullCampgroundLabel,
  fullCampgrounds,
  matchesNights,
  matchesParkLevel,
  sortLiveFacilities,
} from "../src/lib/liveResults.js";
import { candidateSearchWindows } from "../api/_providers/search-windows.js";

// Direct GoingToCamp checks are off by default. This file tests the kept scanner code against stubs.
process.env.GOING_TO_CAMP_DIRECT = "on";

function createResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

function withoutIntegrations(run) {
  const names = [
    "RIDB_API_KEY",
    "RESEND_API_KEY",
    "ALERT_FROM_EMAIL",
    "UPSTASH_REDIS_REST_URL",
    "UPSTASH_REDIS_REST_TOKEN",
  ];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  names.forEach((name) => delete process.env[name]);
  return Promise.resolve(run()).finally(() => {
    names.forEach((name) => {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    });
  });
}

test("map view never shadows the native Map collection with the map icon", async () => {
  const source = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /\bnew Map\(/);
  assert.match(source, /new globalThis\.Map\(/);
});

test("browser live scans merge progressive campground batches without duplicate matches", async () => {
  const offsets = [];
  const snapshots = [];
  const payload = await fetchLiveAvailabilityPages(new URLSearchParams({ country: "US", region: "OR", startDate: "2026-09-05", endDate: "2026-09-06", limit: "2" }), {
    fetchImpl: async (url) => {
      const offset = Number(new URL(url, "https://opencamp.test").searchParams.get("offset"));
      offsets.push(offset);
      const second = offset === 2;
      return new Response(JSON.stringify({
        facilities: second ? [{ id: "b", name: "B" }, { id: "c", name: "C" }] : [{ id: "a", name: "A" }, { id: "b", name: "B" }],
        observations: second ? [{ id: "b", availableSiteCount: 2 }, { id: "c", availableSiteCount: 1 }] : [{ id: "a", availableSiteCount: 1 }, { id: "b", availableSiteCount: 1 }],
        coverage: {
          providers: ["Recreation.gov"], eligible: 4, scanned: 2, matches: 2, offset, limit: 2,
          hasMore: !second, nextOffset: second ? null : 2,
          providerStats: [{ provider: "recreation-gov", label: "Recreation.gov", eligible: 4, batchEligible: 2, scanned: 2, hasMore: !second }],
        },
        warnings: [],
      }), { status: 200, headers: { "content-type": "application/json" } });
    },
    onPage: (page) => snapshots.push(page.facilities.length),
  });
  assert.deepEqual(offsets, [0, 2]);
  assert.deepEqual(snapshots, [2, 3]);
  assert.deepEqual(payload.facilities.map((facility) => facility.id), ["a", "b", "c"]);
  assert.equal(payload.observations.find((record) => record.id === "b").availableSiteCount, 2);
  assert.equal(payload.coverage.scanned, 4);
  assert.equal(payload.coverage.matches, 3);
});

test("just-opened status requires a real closed-to-open transition and expires", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) || null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  const scope = "US|OR|2026-09-05|2026-09-06|1";
  const payload = (count, fetchedAt) => ({
    fetchedAt,
    observations: [{ id: "live-recreation-gov-1", provider: "recreation-gov", targetId: "1", availableSiteCount: count }],
    facilities: count ? [{ id: "live-recreation-gov-1", name: "Real Campground" }] : [],
  });
  reconcileAvailabilityHistory(payload(0, "2026-08-06T12:00:00.000Z"), scope, { storage });
  const opened = reconcileAvailabilityHistory(payload(2, "2026-08-06T12:05:00.000Z"), scope, { storage });
  assert.equal(opened.facilities[0].justOpened, true);
  assert.equal(opened.facilities[0].openedAt, "2026-08-06T12:05:00.000Z");
  const stillOpen = reconcileAvailabilityHistory(payload(1, "2026-08-07T11:59:00.000Z"), scope, { storage });
  assert.equal(stillOpen.facilities[0].justOpened, true);
  const expired = reconcileAvailabilityHistory(payload(1, new Date(new Date("2026-08-06T12:05:00.000Z").getTime() + availabilityHistoryInternals.JUST_OPENED_MS + 1).toISOString()), scope, { storage });
  assert.equal(expired.facilities[0].justOpened, false);
});

test("flexible search windows honor minimum nights and Friday weekend starts", () => {
  assert.deepEqual(candidateSearchWindows({
    searchMode: "flexible",
    startDate: "2026-09-01",
    endDate: "2026-09-15",
    minimumNights: 2,
    weekendsOnly: true,
  }), [
    { startDate: "2026-09-04", endDate: "2026-09-06", nights: 2, offset: 3 },
    { startDate: "2026-09-11", endDate: "2026-09-13", nights: 2, offset: 10 },
  ]);
});

test("Recreation.gov site filters use the provider campsite category", () => {
  const { siteMatchesType } = recreationGovInternals;
  assert.equal(siteMatchesType({ campsite_type: "TENT ONLY" }, "Tent"), true);
  assert.equal(siteMatchesType({ campsite_type: "RV ELECTRIC" }, "RV"), true);
  assert.equal(siteMatchesType({ campsite_type: "STANDARD ELECTRIC" }, "Electric"), true);
  assert.equal(siteMatchesType({ campsite_type: "STANDARD NONELECTRIC" }, "Electric"), false);
  assert.equal(siteMatchesType({ campsite_type: "GROUP STANDARD AREA NONELECTRIC" }, "Group"), true);
  assert.equal(siteMatchesType({ campsite_type: "YURT" }, "Cabin / Yurt"), true);
});

test("live Parks Canada flexible search derives real weekend openings from daily availability", async () => {
  const previousFetch = globalThis.fetch;
  clearGoingToCampCache();
  globalThis.fetch = async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname === "/api/resourceLocation") return {
      ok: true,
      headers: { get: () => "application/json" },
      json: async () => ([{
        resourceLocationId: 910,
        rootMapId: 310,
        resourceCategoryIds: [-2147483648],
        localizedValues: [{ cultureName: "en-CA", fullName: "Test Park - Flexible Campground", website: "https://parks.canada.ca/pn-np/bc/test/visit" }],
      }]),
    };
    assert.equal(parsed.searchParams.get("getDailyAvailability"), "true");
    return {
      ok: true,
      headers: { get: () => "application/json" },
      json: async () => ({
        resourceAvailabilities: {
          1: [{ availability: 5 }, { availability: 5 }, { availability: 5 }, { availability: 0 }, { availability: 0 }, { availability: 1 }, { availability: 1 }, { availability: 1 }, { availability: 1 }, { availability: 1 }, { availability: 0 }, { availability: 0 }, { availability: 1 }, { availability: 1 }, { availability: 1 }],
          2: [{ availability: 5 }, { availability: 5 }, { availability: 5 }, { availability: 0 }, { availability: 0 }, { availability: 1 }, { availability: 1 }, { availability: 1 }, { availability: 1 }, { availability: 1 }, { availability: 1 }, { availability: 1 }, { availability: 1 }, { availability: 1 }, { availability: 1 }],
        },
        mapLinkAvailabilities: {},
      }),
    };
  };
  try {
    const response = createResponse();
    await liveAvailabilityHandler({ method: "GET", query: {
      country: "CA",
      region: "BC",
      provider: "parks-canada",
      startDate: "2026-09-01",
      endDate: "2026-09-15",
      searchMode: "flexible",
      minimumNights: "2",
      weekendsOnly: "1",
    } }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.facilities.length, 1);
    assert.deepEqual(response.body.facilities[0].openings, [
      { startDate: "2026-09-04", endDate: "2026-09-06", nights: 2, availableSiteCount: 2, availableSiteIds: ["1", "2"] },
      { startDate: "2026-09-11", endDate: "2026-09-13", nights: 2, availableSiteCount: 1, availableSiteIds: ["1"] },
    ]);
    assert.match(response.body.facilities[0].bookingUrl, /startDate=2026-09-04/);
  } finally {
    globalThis.fetch = previousFetch;
    clearGoingToCampCache();
  }
});

test("live Parks Canada availability scans the selected stay and follows child campground maps", async () => {
  const previousFetch = globalThis.fetch;
  const calls = [];
  clearGoingToCampCache();
  globalThis.fetch = async (url, options = {}) => {
    const parsed = new URL(url);
    calls.push(parsed);
    assert.equal(parsed.hostname, "reservation.pc.gc.ca");
    assert.match(options.headers.referer, /reservation\.pc\.gc\.ca/);
    if (parsed.pathname === "/api/resourceLocation") {
      return {
        ok: true,
        headers: { get: () => "application/json" },
        json: async () => ([
          {
            resourceLocationId: 900,
            rootMapId: 100,
            resourceCategoryIds: [-2147483648],
            localizedValues: [{ cultureName: "en-CA", fullName: "Glacier - Loop Brook Campground", website: "https://parks.canada.ca/pn-np/bc/glacier/visit" }],
          },
          {
            resourceLocationId: 901,
            rootMapId: 200,
            resourceCategoryIds: [-2147483648],
            localizedValues: [{ cultureName: "en-CA", fullName: "Banff - Tunnel Mountain", website: "https://parks.canada.ca/pn-np/ab/banff/visit" }],
          },
        ]),
      };
    }
    assert.equal(parsed.pathname, "/api/availability/map");
    assert.equal(parsed.searchParams.get("resourceLocationId"), "900");
    assert.equal(parsed.searchParams.get("startDate"), "2026-09-05");
    assert.equal(parsed.searchParams.get("endDate"), "2026-09-06");
    assert.equal(parsed.searchParams.get("filterData"), "[]");
    const mapId = parsed.searchParams.get("mapId");
    return {
      ok: true,
      headers: { get: () => "application/json" },
      json: async () => mapId === "100" ? {
        resourceAvailabilities: {
          1: [{ availability: 0 }],
          2: [{ availability: 1 }],
        },
        mapLinkAvailabilities: { 101: [{ availability: 0 }] },
      } : {
        resourceAvailabilities: { 3: [{ availability: 0 }] },
        mapLinkAvailabilities: {},
      },
    };
  };
  try {
    const response = createResponse();
    await liveAvailabilityHandler({
      method: "GET",
      query: {
        country: "CA",
        region: "BC",
        provider: "parks-canada",
        startDate: "2026-09-05",
        endDate: "2026-09-06",
      },
    }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.mode, "live-availability");
    assert.deepEqual(response.body.coverage.providers, ["Parks Canada"]);
    assert.equal(response.body.coverage.eligible, 1);
    assert.equal(response.body.coverage.scanned, 1);
    assert.equal(response.body.coverage.matches, 1);
    assert.equal(response.body.facilities[0].name, "Glacier - Loop Brook Campground");
    assert.equal(response.body.facilities[0].availableSiteCount, 2);
    assert.equal(response.body.facilities[0].mapsScanned, 2);
    assert.equal(response.body.facilities[0].availabilitySource, "live");
    assert.match(response.body.facilities[0].bookingUrl, /startDate=2026-09-05/);
    assert.equal(calls.filter((url) => url.pathname === "/api/availability/map").length, 2);
  } finally {
    globalThis.fetch = previousFetch;
    clearGoingToCampCache();
  }
});

test("live government scanner bootstraps an official session and retries a provider 403", async () => {
  const previousFetch = globalThis.fetch;
  clearGoingToCampCache();
  let directoryCalls = 0;
  globalThis.fetch = async (url, options = {}) => {
    const parsed = new URL(url);
    if (parsed.pathname === "/") {
      return {
        ok: true,
        status: 200,
        headers: { getSetCookie: () => ["XSRF-TOKEN=session-token; path=/; secure", "provider-session=abc123; path=/; secure"] },
      };
    }
    if (parsed.pathname === "/api/resourceLocation") {
      directoryCalls += 1;
      if (directoryCalls === 1) return { ok: false, status: 403, headers: { get: () => "application/json" } };
      assert.match(options.headers.cookie, /provider-session=abc123/);
      assert.equal(options.headers["x-xsrf-token"], "session-token");
      return {
        ok: true,
        status: 200,
        headers: { get: () => "application/json" },
        json: async () => ([{
          resourceLocationId: 903,
          rootMapId: 301,
          resourceCategoryIds: [-2147483648],
          localizedValues: [{ cultureName: "en-CA", fullName: "Glacier - Session Test", website: "https://parks.canada.ca/pn-np/bc/glacier/visit" }],
        }]),
      };
    }
    return {
      ok: true,
      status: 200,
      headers: { get: () => "application/json" },
      json: async () => ({ resourceAvailabilities: {}, mapLinkAvailabilities: {} }),
    };
  };
  try {
    const response = createResponse();
    await liveAvailabilityHandler({ method: "GET", query: {
      country: "CA",
      region: "BC",
      provider: "parks-canada",
      startDate: "2026-09-05",
      endDate: "2026-09-06",
    } }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.coverage.scanned, 1);
    assert.equal(directoryCalls, 2);
  } finally {
    globalThis.fetch = previousFetch;
    clearGoingToCampCache();
  }
});

test("production live scanner routes allowlisted government requests through its protected Edge gateway", async () => {
  const previousFetch = globalThis.fetch;
  const previousSecret = process.env.SCANNER_PROXY_SECRET;
  const previousGatewayUrl = process.env.GOING_TO_CAMP_GATEWAY_URL;
  process.env.SCANNER_PROXY_SECRET = "gateway-test-secret";
  process.env.GOING_TO_CAMP_GATEWAY_URL = "https://scanner-gateway.example/api/going-to-camp-gateway";
  clearGoingToCampCache();
  globalThis.fetch = async (url, options = {}) => {
    const parsed = new URL(url);
    assert.equal(parsed.hostname, "scanner-gateway.example");
    assert.equal(parsed.pathname, "/api/going-to-camp-gateway");
    assert.equal(options.headers["x-opencamp-gateway-secret"], "gateway-test-secret");
    if (parsed.searchParams.get("path") === "resource-locations") {
      return {
        ok: true,
        status: 200,
        headers: { get: () => "application/json" },
        json: async () => ([{
          resourceLocationId: 904,
          rootMapId: 302,
          resourceCategoryIds: [-2147483648],
          localizedValues: [{ cultureName: "en-CA", fullName: "Glacier - Gateway Test", website: "https://parks.canada.ca/pn-np/bc/glacier/visit" }],
        }]),
      };
    }
    assert.equal(parsed.searchParams.get("path"), "availability-map");
    assert.equal(parsed.searchParams.get("mapId"), "302");
    return {
      ok: true,
      status: 200,
      headers: { get: () => "application/json" },
      json: async () => ({ resourceAvailabilities: { 10: [{ availability: 0 }] }, mapLinkAvailabilities: {} }),
    };
  };
  try {
    const response = createResponse();
    await liveAvailabilityHandler({ method: "GET", query: {
      country: "CA",
      region: "BC",
      provider: "parks-canada",
      startDate: "2026-09-05",
      endDate: "2026-09-06",
    } }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.coverage.scanned, 1);
    assert.equal(response.body.coverage.matches, 1);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousSecret === undefined) delete process.env.SCANNER_PROXY_SECRET;
    else process.env.SCANNER_PROXY_SECRET = previousSecret;
    if (previousGatewayUrl === undefined) delete process.env.GOING_TO_CAMP_GATEWAY_URL;
    else process.env.GOING_TO_CAMP_GATEWAY_URL = previousGatewayUrl;
    clearGoingToCampCache();
  }
});

test("government Edge gateway requires its secret and only forwards allowlisted paths", async () => {
  const previousSecret = process.env.SCANNER_PROXY_SECRET;
  const previousFetch = globalThis.fetch;
  process.env.SCANNER_PROXY_SECRET = "gateway-handler-secret";
  let upstreamCalls = 0;
  globalThis.fetch = async (url) => {
    upstreamCalls += 1;
    assert.equal(new URL(url).hostname, "reservation.pc.gc.ca");
    return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const unauthorized = await goingToCampGatewayHandler(new Request("https://opencamp.test/api/going-to-camp-gateway?provider=parks-canada&path=resource-locations"));
    assert.equal(unauthorized.status, 401);
    const unsupported = await goingToCampGatewayHandler(new Request("https://opencamp.test/api/going-to-camp-gateway?provider=parks-canada&path=anything", { headers: { "x-opencamp-gateway-secret": "gateway-handler-secret" } }));
    assert.equal(unsupported.status, 400);
    const allowed = await goingToCampGatewayHandler(new Request("https://opencamp.test/api/going-to-camp-gateway?provider=parks-canada&path=resource-locations", { headers: { "x-opencamp-gateway-secret": "gateway-handler-secret" } }));
    assert.equal(allowed.status, 200);
    const equipment = await goingToCampGatewayHandler(new Request("https://opencamp.test/api/going-to-camp-gateway?provider=parks-canada&path=equipment", { headers: { "x-opencamp-gateway-secret": "gateway-handler-secret" } }));
    assert.equal(equipment.status, 200);
    assert.equal(upstreamCalls, 2);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousSecret === undefined) delete process.env.SCANNER_PROXY_SECRET;
    else process.env.SCANNER_PROXY_SECRET = previousSecret;
  }
});

test("live availability returns a real zero without adding sample matches", async () => {
  const previousFetch = globalThis.fetch;
  clearGoingToCampCache();
  globalThis.fetch = async (url) => {
    const parsed = new URL(url);
    return parsed.pathname === "/api/resourceLocation" ? {
      ok: true,
      headers: { get: () => "application/json" },
      json: async () => ([{
        resourceLocationId: 902,
        rootMapId: 300,
        resourceCategoryIds: [-2147483648],
        localizedValues: [{ cultureName: "en-CA", fullName: "Pacific Rim - Green Point", website: "https://parks.canada.ca/pn-np/bc/pacificrim/visit" }],
      }]),
    } : {
      ok: true,
      headers: { get: () => "application/json" },
      json: async () => ({ resourceAvailabilities: { 5: [{ availability: 1 }] }, mapLinkAvailabilities: {} }),
    };
  };
  try {
    const response = createResponse();
    await liveAvailabilityHandler({ method: "GET", query: {
      region: "BC",
      provider: "parks-canada",
      startDate: "2026-09-05",
      endDate: "2026-09-06",
    } }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.coverage.scanned, 1);
    assert.equal(response.body.coverage.matches, 0);
    assert.deepEqual(response.body.facilities, []);
    // A checked-but-full campground still carries enough identity to set a watch on it.
    assert.equal(response.body.observations.length, 1);
    const observation = response.body.observations[0];
    assert.equal(observation.name, "Pacific Rim - Green Point");
    assert.equal(observation.availableSiteCount, 0);
    assert.equal(observation.providerLabel, "Parks Canada");
    assert.equal(observation.targetId, "902");
    assert.match(observation.bookingUrl, /^https:\/\//);
  } finally {
    globalThis.fetch = previousFetch;
    clearGoingToCampCache();
  }
});

test("live results sort by soonest opening, most sites, and distance", () => {
  const facilities = [
    { id: "a", name: "Alder", availableSiteCount: 2, latitude: 45, longitude: -120, openings: [{ startDate: "2026-09-20", nights: 2 }] },
    { id: "b", name: "Birch", availableSiteCount: 9, latitude: 49, longitude: -120, openings: [{ startDate: "2026-09-12", nights: 3 }] },
    { id: "c", name: "Cedar", availableSiteCount: 4, latitude: 44, longitude: -120, openings: [] },
  ];

  assert.deepEqual(sortLiveFacilities(facilities, "soonest").map((facility) => facility.id), ["b", "a", "c"]);
  assert.deepEqual(sortLiveFacilities(facilities, "sites").map((facility) => facility.id), ["b", "c", "a"]);
  assert.deepEqual(sortLiveFacilities(facilities, "name").map((facility) => facility.id), ["a", "b", "c"]);
  assert.deepEqual(
    sortLiveFacilities(facilities, "nearest", { lat: 44.1, lng: -120 }).map((facility) => facility.id),
    ["c", "a", "b"],
  );
  // Without a granted location the order is left untouched rather than guessed.
  assert.deepEqual(sortLiveFacilities(facilities, "nearest", null).map((facility) => facility.id), ["a", "b", "c"]);
});

test("nights and park-system filters never discard results the provider did not describe", () => {
  const twoNight = { openings: [{ nights: 2 }] };
  const threeNight = { openings: [{ nights: 3 }, { nights: 1 }] };
  const undescribed = { openings: [] };

  assert.equal(matchesNights(twoNight, 3), false);
  assert.equal(matchesNights(threeNight, 3), true);
  assert.equal(matchesNights(undescribed, 3), true);
  assert.equal(matchesNights(twoNight, 0), true);

  assert.equal(matchesParkLevel({ source: "federal" }, "federal"), true);
  assert.equal(matchesParkLevel({ source: "canada-federal" }, "federal"), true);
  assert.equal(matchesParkLevel({ source: "provincial" }, "state"), true);
  assert.equal(matchesParkLevel({ source: "bc-parks" }, "federal"), false);
  assert.equal(matchesParkLevel({ source: "private" }, "all"), true);
});

test("full campgrounds come only from real scans and never duplicate an open result", () => {
  const payload = {
    facilities: [{ id: "live-recreation-gov-1", name: "Open Camp", availableSiteCount: 3 }],
    observations: [
      { id: "live-recreation-gov-1", name: "Open Camp", source: "federal", availableSiteCount: 3 },
      { id: "live-recreation-gov-2", name: "Sold Out Camp", park: "Cascades", source: "federal", availableSiteCount: 0 },
      { id: "live-recreation-gov-3", name: "Nearly Full Camp", source: "federal", availableSiteCount: 1 },
      { id: "live-parks-canada-4", name: "Provincial Camp", source: "provincial", availableSiteCount: 0 },
      { id: "live-recreation-gov-5", availableSiteCount: 0 },
    ],
  };

  const full = fullCampgrounds(payload, { minimumSites: 2 });
  assert.deepEqual(full.map((record) => record.name), ["Nearly Full Camp", "Provincial Camp", "Sold Out Camp"]);
  assert.deepEqual(fullCampgrounds(payload, { minimumSites: 2, parkLevel: "state" }).map((record) => record.name), ["Provincial Camp"]);
  assert.deepEqual(fullCampgrounds(payload, { minimumSites: 2, query: "sold" }).map((record) => record.name), ["Sold Out Camp"]);
  assert.match(fullCampgroundLabel({ availableSiteCount: 0 }), /no site free/);
  assert.match(fullCampgroundLabel({ availableSiteCount: 1 }, 3), /only 1 site free/);
});

test("opening site lists group by loop and only report sites the provider returned", () => {
  assert.equal(
    describeOpeningSites({
      availableSiteCount: 3,
      availableSiteLabels: [{ site: "001", loop: "Sage Loop" }, { site: "002", loop: "Sage Loop" }, { site: "A12", loop: "Pine Loop" }],
    }),
    "Sage Loop: #001, #002 · Pine Loop: #A12",
  );
  assert.equal(describeOpeningSites({ availableSiteCount: 2, availableSiteIds: ["77", "78"] }), "#77, #78");
  assert.equal(describeOpeningSites({ availableSiteCount: 40, availableSiteIds: ["1", "2", "3", "4", "5", "6", "7"] }, 3), "#1, #2, #3 +37 more");
  assert.equal(describeOpeningSites({ availableSiteCount: 9 }), "");
  assert.equal(
    describeOpeningSites({ availableSiteCount: 5, availableSiteLabels: [..."1234"].map((site) => ({ site, loop: "A" })).concat({ site: "9", loop: "B" }) }, 2),
    "A: #1, #2 · B: #9 +2 more",
  );
});

test("live availability validates date ranges before contacting providers", async () => {
  const previousFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return { ok: true, json: async () => ({}) }; };
  try {
    const response = createResponse();
    await liveAvailabilityHandler({ method: "GET", query: { startDate: "2026-09-06", endDate: "2026-09-05" } }, response);
    assert.equal(response.statusCode, 400);
    assert.match(response.body.error, /between 1 and 14 nights/);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("live Recreation.gov availability requires every night of a cross-month stay", async () => {
  const previousFetch = globalThis.fetch;
  const previousKey = process.env.RIDB_API_KEY;
  process.env.RIDB_API_KEY = "ridb-live-test-key";
  const monthCalls = [];
  let septemberRateLimited = false;
  globalThis.fetch = async (url, options = {}) => {
    const parsed = new URL(url);
    if (parsed.hostname === "ridb.recreation.gov") {
      assert.equal(options.headers.apikey, "ridb-live-test-key");
      assert.equal(parsed.searchParams.get("state"), "OR");
      return {
        ok: true,
        json: async () => ({
          RECDATA: [{
            FacilityID: "555",
            FacilityName: "Test Mountain Campground",
            FacilityLatitude: 44.5,
            FacilityLongitude: -121.7,
            FacilityTypeDescription: "Campground",
            Reservable: true,
          }],
          METADATA: { RESULTS: { TOTAL_COUNT: 1 } },
        }),
      };
    }
    assert.equal(parsed.hostname, "www.recreation.gov");
    assert.equal(parsed.pathname, "/api/camps/availability/campground/555/month");
    assert.match(options.headers.referer, /recreation\.gov/);
    const month = parsed.searchParams.get("start_date");
    monthCalls.push(month);
    const october = month.startsWith("2026-10");
    if (!october && !septemberRateLimited) {
      septemberRateLimited = true;
      return { ok: false, status: 429, headers: { get: () => "0" } };
    }
    return {
      ok: true,
      json: async () => ({ campsites: {
        1001: { availabilities: october ? { "2026-10-01T00:00:00Z": "Available" } : { "2026-09-30T00:00:00Z": "Available" } },
        1002: { availabilities: october ? { "2026-10-01T00:00:00Z": "Reserved" } : { "2026-09-30T00:00:00Z": "Available" } },
      } }),
    };
  };
  try {
    const response = createResponse();
    await liveAvailabilityHandler({ method: "GET", query: {
      country: "US",
      region: "OR",
      provider: "recreation-gov",
      startDate: "2026-09-30",
      endDate: "2026-10-02",
    } }, response);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body.coverage.providers, ["Recreation.gov"]);
    assert.equal(response.body.coverage.scanned, 1);
    assert.equal(response.body.coverage.matches, 1);
    assert.equal(response.body.facilities[0].availableSiteCount, 1);
    assert.deepEqual(response.body.facilities[0].availableSiteIds, ["1001"]);
    assert.deepEqual(response.body.facilities[0].availableSiteLabels, [{ site: "1001", loop: "" }]);
    assert.equal(monthCalls.length, 3);
    assert.equal(monthCalls.filter((month) => month.startsWith("2026-09")).length, 2);
    assert.match(response.body.facilities[0].bookingUrl, /start=2026-09-30/);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.RIDB_API_KEY;
    else process.env.RIDB_API_KEY = previousKey;
  }
});

test("live ReserveCalifornia availability counts only units free for the full stay", async () => {
  const previousFetch = globalThis.fetch;
  clearUseDirectCache();
  const gridBodies = [];
  globalThis.fetch = async (url, options = {}) => {
    const parsed = new URL(url);
    assert.equal(parsed.hostname, "california-rdr.prod.cali.rd12.recreation-management.tylerapp.com");
    if (parsed.pathname === "/rdr/fd/places") {
      return { ok: true, json: async () => ([{ PlaceId: 44, Name: "Redwood State Park", City: "Santa Cruz", State: "CA" }]) };
    }
    if (parsed.pathname === "/rdr/fd/facilities") {
      return { ok: true, json: async () => ([{ FacilityId: 700, PlaceId: 44, Name: "Redwood Campground", AllowWebBooking: true }]) };
    }
    assert.equal(parsed.pathname, "/rdr/search/grid");
    assert.equal(options.method, "POST");
    const body = JSON.parse(options.body);
    gridBodies.push(body);
    assert.equal(body.StartDate, "09-05-2026");
    assert.equal(body.EndDate, "09-07-2026");
    assert.equal(body.FacilityId, 700);
    return { ok: true, json: async () => ({ Facility: {
      Latitude: 37.1,
      Longitude: -122.1,
      Units: {
        one: { UnitId: 1, Slices: {
          first: { Date: "2026-09-05", IsFree: true, IsBlocked: false, IsWalkin: false },
          second: { Date: "2026-09-06", IsFree: true, IsBlocked: false, IsWalkin: false },
        } },
        two: { UnitId: 2, Slices: {
          first: { Date: "2026-09-05", IsFree: true, IsBlocked: false, IsWalkin: false },
          second: { Date: "2026-09-06", IsFree: false, IsBlocked: false, IsWalkin: false },
        } },
      },
    } }) };
  };
  try {
    const response = createResponse();
    await liveAvailabilityHandler({ method: "GET", query: {
      country: "US",
      region: "CA",
      provider: "reserve-california",
      startDate: "2026-09-05",
      endDate: "2026-09-07",
    } }, response);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body.coverage.providers, ["ReserveCalifornia"]);
    assert.equal(response.body.coverage.matches, 1);
    assert.equal(response.body.facilities[0].availableSiteCount, 1);
    assert.deepEqual(response.body.facilities[0].availableSiteIds, ["1"]);
    assert.equal(response.body.facilities[0].latitude, 37.1);
    assert.match(response.body.facilities[0].bookingUrl, /\/park\/44\/700$/);
    assert.equal(gridBodies.length, 1);
  } finally {
    globalThis.fetch = previousFetch;
    clearUseDirectCache();
  }
});

test("map date filters use live availability and keep secondary listings opt-in", async () => {
  const source = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  const liveSource = await readFile(new URL("../src/lib/liveAvailability.js", import.meta.url), "utf8");
  assert.match(source, /fetchLiveAvailabilityPages/);
  assert.match(liveSource, /\/api\/live-availability/);
  assert.match(source, /More campground places/);
  assert.match(source, /availableSiteCount/);
  assert.doesNotMatch(source, /demo matches/i);
});

test("status reports a zero-cost unconfigured hobby mode without exposing secrets", () => withoutIntegrations(async () => {
  const response = createResponse();
  await statusHandler({ method: "GET" }, response);
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body.integrations, { ridb: false, email: false, storage: false, canadianFeed: false });
  assert.match(response.body.dataSources.canadaFederal, /links to its booking search$/);
  assert.match(response.body.dataSources.unitedStatesState, /Washington/);
  assert.equal(response.body.costs.requiredPaidServices, 0);
}));

test("campgrounds returns an empty unconfigured response when no RIDB key exists", () => withoutIntegrations(async () => {
  const response = createResponse();
  await campgroundsHandler({ method: "GET", query: {} }, response);
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.mode, "unconfigured");
  assert.deepEqual(response.body.facilities, []);
}));

test("campgrounds rejects unsupported methods", async () => {
  const response = createResponse();
  await campgroundsHandler({ method: "POST", query: {} }, response);
  assert.equal(response.statusCode, 405);
  assert.equal(response.headers.Allow, "GET");
});

test("U.S. state park directory requires a state", async () => {
  const previousFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return { ok: true, json: async () => ({}) }; };
  try {
    const response = createResponse();
    await usCampgroundsHandler({ method: "GET", query: { source: "all" } }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.requiresState, true);
    assert.deepEqual(response.body.facilities, []);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("U.S. state and private directory rejects unsupported methods", async () => {
  const response = createResponse();
  await usCampgroundsHandler({ method: "POST", query: {} }, response);
  assert.equal(response.statusCode, 405);
  assert.equal(response.headers.Allow, "GET");
});

test("map index paginates official RIDB campground coordinates for a selected state", async () => {
  const previousKey = process.env.RIDB_API_KEY;
  const previousFetch = globalThis.fetch;
  process.env.RIDB_API_KEY = "private-map-test-key";
  globalThis.fetch = async (url, options = {}) => {
    const parsed = new URL(url);
    assert.equal(parsed.hostname, "ridb.recreation.gov");
    assert.equal(parsed.searchParams.get("state"), "OR");
    assert.equal(parsed.searchParams.get("activity"), "9");
    assert.equal(parsed.searchParams.get("full"), "false");
    assert.equal(options.headers.apikey, "private-map-test-key");
    const offset = Number(parsed.searchParams.get("offset"));
    return {
      ok: true,
      json: async () => ({
        RECDATA: [{
          FacilityID: String(7000 + offset),
          FacilityName: `Oregon Campground ${offset}`,
          FacilityLatitude: 44 + offset / 10000,
          FacilityLongitude: -122,
          FacilityReservationURL: "https://www.recreation.gov/camping/campgrounds/7000",
          FacilityTypeDescription: "Campground",
          Reservable: true,
        }],
        METADATA: { RESULTS: { TOTAL_COUNT: 120 } },
      }),
    };
  };
  try {
    const response = createResponse();
    await mapCampgroundsHandler({ method: "GET", query: { country: "US", region: "OR" } }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.mode, "official-map");
    assert.equal(response.body.coverage.ridbAvailable, 120);
    assert.equal(response.body.coverage.ridbMapped, 3);
    assert.deepEqual(response.body.facilities.map((record) => record.source), ["federal", "federal", "federal"]);
    assert.equal(response.body.facilities.every((record) => record.state === "OR" && record.officialRecord), true);
    assert.match(response.headers["Cache-Control"], /s-maxage=86400/);
    assert.match(response.body.notice, /does not indicate current campsite availability/i);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.RIDB_API_KEY;
    else process.env.RIDB_API_KEY = previousKey;
  }
});

test("map index adds official Parks Canada and BC Parks camping geometry", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const parsed = new URL(url);
    if (parsed.hostname === "services2.arcgis.com") {
      assert.equal(parsed.searchParams.get("groupByFieldsForStatistics"), "Name_e,URL_e", "campsites are grouped by the server");
      assert.equal(parsed.searchParams.get("outSR"), "4326");
      return {
        ok: true,
        json: async () => ({ features: [
          { attributes: { Name_e: "Pacific Rim Campground", URL_e: null, sites: 90 }, aggregateGeometries: { center: { x: -125.2, y: 49.2 } } },
          { attributes: { Name_e: "Pacific Rim Campground", URL_e: "PRM-1", sites: 1 }, aggregateGeometries: { center: { x: -125.1, y: 49.1 } } },
          { attributes: { Name_e: "042", URL_e: null, sites: 1 }, aggregateGeometries: { center: { x: -125.7, y: 49.1 } } },
          { attributes: { Name_e: "Banff Campground", URL_e: "https://parks.canada.ca/pn-np/ab/banff/activ/camping", sites: 5 }, aggregateGeometries: { center: { x: -115.5, y: 51.2 } } },
        ] }),
      };
    }
    if (parsed.hostname === "cms.bcparks.ca") {
      assert.equal(parsed.searchParams.get("_limit"), "2000");
      return {
        ok: true,
        json: async () => ({ data: [
          {
            orcs: 90,
            protectedAreaName: "Alice Lake Park",
            slug: "alice-lake-park",
            parkCampingTypes: [{ code: "frontcountry-camping" }, { code: "group-camping" }],
            parkLocations: [{ searchArea: "Sea to Sky" }],
          },
          { orcs: 91, protectedAreaName: "Day-use Park", slug: "day-use-park", parkCampingTypes: [] },
        ] }),
      };
    }
    assert.equal(parsed.hostname, "maps.gov.bc.ca");
    assert.equal(parsed.searchParams.get("returnGeometry"), "true");
    assert.equal(parsed.searchParams.get("outSR"), "4326");
    const offset = Number(parsed.searchParams.get("resultOffset"));
    return {
      ok: true,
      json: async () => ({ features: offset === 0 ? [{
        attributes: {
          ORCS_PRIMARY: "0090",
          PROTECTED_LANDS_NAME: "Alice Lake Park",
          SEARCH_AREA: "Sea to Sky",
          PARK_WEBSITE_URL: "https://bcparks.ca/alice-lake-park/",
        },
        geometry: { x: -123.1182, y: 49.7819 },
      }] : [] }),
    };
  };
  try {
    const response = createResponse();
    await mapCampgroundsHandler({ method: "GET", query: { country: "CA", region: "BC" } }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.coverage.parksCanadaMapped, 1);
    assert.equal(response.body.coverage.bcParksAvailable, 1);
    assert.equal(response.body.coverage.bcParksMapped, 1);
    const parksCanada = response.body.facilities.find((record) => record.source === "canada-federal");
    const bcPark = response.body.facilities.find((record) => record.source === "bc-parks");
    assert.equal(parksCanada.name, "Pacific Rim Campground");
    assert.equal(parksCanada.state, "BC");
    assert.equal(parksCanada.latitude, 49.2);
    assert.equal(parksCanada.longitude, -125.2);
    assert.equal(response.body.facilities.filter((record) => record.source === "canada-federal").length, 1);
    assert.equal(bcPark.name, "Alice Lake Park");
    assert.equal(bcPark.state, "BC");
    assert.equal(bcPark.latitude, 49.7819);
    assert.equal(bcPark.parent, "Frontcountry camping · Group camping");
    assert.equal(bcPark.officialRecord, true);
    assert.equal(bcPark.availabilityKnown, false);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("map index rejects unsupported methods", async () => {
  const response = createResponse();
  await mapCampgroundsHandler({ method: "POST", query: {} }, response);
  assert.equal(response.statusCode, 405);
  assert.equal(response.headers.Allow, "GET");
});

test("Canadian directory requires a province before listing provincial parks", async () => {
  const previousFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return { ok: true, json: async () => ({}) }; };
  try {
    const response = createResponse();
    await canadaCampgroundsHandler({ method: "GET", query: { source: "provincial" } }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.requiresProvinceForProvincial, true);
    assert.deepEqual(response.body.facilities, []);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("Canadian directory combines Parks Canada with example provincial parks", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const value = String(url);
    if (value.includes("services2.arcgis.com")) {
      return {
        ok: true,
        json: async () => ({ features: [
          { attributes: { Name_e: "Tunnel Mountain Village I", Nom_f: "Mont-Tunnel", URL_e: "https://parks.canada.ca/pn-np/ab/banff/activ/camping" }, aggregateGeometries: { center: { x: -115.5, y: 51.2 } } },
          { attributes: { Name_e: "Federal Campground Without URL", URL_e: null }, aggregateGeometries: { center: { x: -118, y: 53 } } },
          { attributes: { Name_e: "Ontario Campground", URL_e: null }, aggregateGeometries: { center: { x: -76, y: 44.4 } } },
        ] }),
      };
    }
    throw new Error(`Unexpected request to ${value}`);
  };

  try {
    const response = createResponse();
    await canadaCampgroundsHandler({ method: "GET", query: { source: "all", province: "AB", limit: "20" } }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.mode, "open-data");
    assert.equal(response.body.pagination.total, 4);
    assert.deepEqual(response.body.facilities.map((record) => record.source).sort(), ["federal", "federal", "provincial", "provincial"]);
    assert.equal(response.body.facilities.find((record) => record.source === "federal").officialRecord, true);
    assert.equal(response.body.facilities.find((record) => record.name === "Federal Campground Without URL").province, "AB");
    assert.equal(response.body.facilities.find((record) => record.source === "provincial").curatedFallback, true);
    assert.match(response.body.notice, /This list is partial/);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("Canadian directory falls back to example parks when the provincial list is unavailable", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("services2.arcgis.com")) return { ok: true, json: async () => ({ features: [] }) };
    return { ok: false, status: 503, json: async () => ({}) };
  };
  try {
    const response = createResponse();
    await canadaCampgroundsHandler({ method: "GET", query: { source: "provincial", province: "BC", limit: "20" } }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.mode, "partial-open-data");
    assert.ok(response.body.facilities.length >= 2);
    assert.equal(response.body.facilities.every((record) => record.curatedFallback && record.province === "BC"), true);
    assert.ok(response.body.coverage.curatedProvincialCounts.BC >= 2);
    assert.match(response.body.notice, /This list is partial/);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("curated Canadian fallback covers every province and territory with public campground links", () => {
  const provinceCodes = ["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"];
  const provincialRecords = canadaDirectoryFallback.filter((record) => record.source === "provincial");
  provinceCodes.forEach((province) => {
    assert.ok(provincialRecords.some((record) => record.province === province), `Missing provincial fallback for ${province}`);
  });
  provincialRecords.forEach((record) => assert.match(record.officialUrl, /^https:\/\//));
});

test("Canadian directory rejects unsupported methods", async () => {
  const response = createResponse();
  await canadaCampgroundsHandler({ method: "POST", query: {} }, response);
  assert.equal(response.statusCode, 405);
  assert.equal(response.headers.Allow, "GET");
});

test("campgrounds maps official RIDB facility records without exposing the API key", async () => {
  const previousKey = process.env.RIDB_API_KEY;
  const previousFetch = globalThis.fetch;
  process.env.RIDB_API_KEY = "private-test-key";
  globalThis.fetch = async (url, options) => {
    assert.match(String(url), /\/facilities\/232445\?full=true/);
    assert.equal(options.headers.apikey, "private-test-key");
    return {
      ok: true,
      json: async () => ({
        FacilityID: "232445",
        FacilityName: "Watchman Campground",
        FacilityDescription: "Official campground description",
        FacilityLatitude: 37.19,
        FacilityLongitude: -112.98,
        FacilityReservationURL: "https://www.recreation.gov/camping/campgrounds/232445",
        Reservable: true,
        LastUpdatedDate: "2026-08-01",
        FACILITYADDRESS: [{ FacilityAddressType: "Physical", AddressStateCode: "UT", City: "Springdale" }],
        MEDIA: [],
      }),
    };
  };

  try {
    const response = createResponse();
    await campgroundsHandler({ method: "GET", query: { ids: "232445" } }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.mode, "official-metadata");
    assert.equal(response.body.facilities[0].state, "UT");
    assert.equal(JSON.stringify(response.body).includes("private-test-key"), false);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.RIDB_API_KEY;
    else process.env.RIDB_API_KEY = previousKey;
  }
});

test("camping guides use unique titles and secure public-source links", () => {
  assert.equal(campingGuides.length, 10);
  assert.equal(new Set(campingGuides.map((guide) => guide.title)).size, campingGuides.length);
  campingGuides.forEach((guide) => {
    assert.match(guide.url, /^https:\/\//);
    assert.ok(guide.summary.length > 40);
    assert.ok(guide.tips.length >= 2);
  });
});

test("road-trip presets contain only mapped campgrounds and at least two stops", () => {
  const campgroundIds = new Set(campgrounds.map((campground) => campground.id));
  assert.equal(tripPresets.length, 6);
  tripPresets.forEach((trip) => {
    assert.ok(trip.stopIds.length >= 2);
    assert.equal(new Set(trip.stopIds).size, trip.stopIds.length);
    trip.stopIds.forEach((id) => assert.equal(campgroundIds.has(id), true));
  });
});

test("availability windows support overlap and exact-date matching", () => {
  const opening = { start: "Aug 12", end: "Aug 16", nights: 4, count: 3, adjacentCount: 2 };
  assert.equal(windowMatchesPreferences(opening, { dateFrom: "2026-08-10", dateTo: "2026-08-13" }, 2026), true);
  assert.equal(windowMatchesPreferences(opening, { dateFrom: "2026-08-13", dateTo: "2026-08-15", exactDates: true }, 2026), true);
  assert.equal(windowMatchesPreferences(opening, { dateFrom: "2026-08-11", dateTo: "2026-08-15", exactDates: true }, 2026), false);
  assert.equal(windowMatchesPreferences(opening, { minimumNights: 5 }, 2026), false);
  assert.equal(windowMatchesPreferences(opening, { minimumSites: 4 }, 2026), false);
  assert.equal(windowMatchesPreferences(opening, { minimumSites: 2, adjacentOnly: true }, 2026), true);
  assert.equal(windowMatchesPreferences(opening, { minimumSites: 3, adjacentOnly: true }, 2026), false);
  assert.equal(openingLabelToUtc("Aug 12", 2026)?.toISOString(), "2026-08-12T00:00:00.000Z");
});

test("sample campground pages carry no invented ratings or signal readings", () => {
  campgrounds.forEach((campground) => {
    ["rating", "reviewCount", "baselineSignalReports"].forEach((field) => assert.equal(field in campground, false));
    campground.windows.forEach((opening) => {
      assert.ok(opening.adjacentCount >= 0);
      assert.ok(opening.adjacentCount <= opening.count);
    });
  });
});

test("planning date bounds span exactly 120 days", () => {
  assert.deepEqual(planningDateBounds(new Date(2026, 7, 5, 19, 30)), { min: "2026-08-05", max: "2026-12-03" });
});

test("nearby campground suggestions are distance-sorted and exclude the current park", () => {
  const current = { id: "origin", lat: 0, lng: 0 };
  const candidates = [
    current,
    { id: "far", lat: 0, lng: 2 },
    { id: "near", lat: 0, lng: 1 },
  ];
  assert.deepEqual(nearbyCampgrounds(current, candidates, 2).map((campground) => campground.id), ["near", "far"]);
  assert.ok(distanceMiles(current, candidates[2]) > 68 && distanceMiles(current, candidates[2]) < 70);
});

test("cell summaries average only reports for the matching carrier", () => {
  const summary = summarizeSignalReports([
    { carrier: "Verizon", strength: 1 },
    { carrier: "Verizon", strength: 3 },
    { carrier: "AT&T", strength: 4 },
  ]);
  assert.deepEqual(summary.find((carrier) => carrier.carrier === "Verizon"), { carrier: "Verizon", average: 2, count: 2 });
  assert.deepEqual(summary.find((carrier) => carrier.carrier === "T-Mobile"), { carrier: "T-Mobile", average: null, count: 0 });
});

test("weather helpers map conditions and normalize four daily forecasts", () => {
  assert.equal(weatherKind(0), "clear");
  assert.equal(weatherKind(63), "rain");
  assert.equal(weatherLabel(96), "Thunderstorms");
  const forecast = normalizeForecast({
    daily: {
      time: ["2026-08-05", "2026-08-06", "2026-08-07", "2026-08-08", "2026-08-09"],
      weather_code: [0, 2, 61, 95, 3],
      temperature_2m_max: [95.2, 92.8, 88.1, 84.9, 86],
      temperature_2m_min: [71.2, 70.1, 68.7, 66.4, 65],
      precipitation_probability_max: [2, 8, 55, 70, 12],
      wind_speed_10m_max: [10.2, 8.8, 12.4, 18.6, 9],
    },
  });
  assert.equal(forecast.length, 4);
  assert.deepEqual(forecast[0], { date: "2026-08-05", code: 0, label: "Clear", high: 95, low: 71, precipitation: 2, wind: 10 });
  const url = openMeteoForecastUrl(33.9914, -116.0628);
  assert.equal(url.hostname, "api.open-meteo.com");
  assert.equal(url.searchParams.get("forecast_days"), "4");
  assert.match(url.searchParams.get("daily"), /weather_code/);
});

test("weather endpoint validates coordinates and methods", async () => {
  const invalid = createResponse();
  await weatherHandler({ method: "GET", query: { latitude: "200", longitude: "0" } }, invalid);
  assert.equal(invalid.statusCode, 400);
  const method = createResponse();
  await weatherHandler({ method: "POST", query: {} }, method);
  assert.equal(method.statusCode, 405);
  assert.equal(method.headers.Allow, "GET");
});

test("weather endpoint returns a cached attributed live forecast without an API key", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.match(String(url), /^https:\/\/api\.open-meteo\.com\/v1\/forecast/);
    return {
      ok: true,
      json: async () => ({
        timezone: "America/Los_Angeles",
        daily: {
          time: ["2026-08-05"],
          weather_code: [1],
          temperature_2m_max: [96],
          temperature_2m_min: [72],
          precipitation_probability_max: [1],
          wind_speed_10m_max: [11],
        },
      }),
    };
  };
  try {
    const response = createResponse();
    await weatherHandler({ method: "GET", query: { latitude: "33.9914", longitude: "-116.0628" } }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.mode, "live-forecast");
    assert.equal(response.body.source, "Open-Meteo");
    assert.equal(response.body.forecast[0].high, 96);
    assert.match(response.headers["Cache-Control"], /s-maxage=1800/);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("weather endpoint fails safely when the upstream forecast is unavailable", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 503 });
  try {
    const response = createResponse();
    await weatherHandler({ method: "GET", query: { latitude: "33.9914", longitude: "-116.0628" } }, response);
    assert.equal(response.statusCode, 502);
    assert.match(response.body.error, /temporarily unavailable/i);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("blocked booking systems are explained in plain words", () => {
  assert.equal(explainScanWarning("Parks Canada session bootstrap returned 403"), "Parks Canada is blocking automated checks, so its campgrounds weren't checked.");
  assert.match(explainScanWarning("Recreation.gov availability returned 429"), /^Recreation\.gov is limiting requests/);
  assert.match(explainScanWarning("BC Parks returned 502"), /^BC Parks didn't answer/);
  assert.match(explainScanWarning(), /Try the same search/);
});

test("national parks fall in the right province without a province in their link", () => {
  for (const [province, latitude, longitude] of [
    ["BC", 51.18, -116.12], ["AB", 51.18, -115.57], ["BC", 51.44, -116.45], ["AB", 52.85, -118.08], ["BC", 49.06, -125.72], ["AB", 49.05, -113.9],
    ["SK", 53.93, -106.08], ["MB", 50.65, -99.97], ["ON", 44.34, -75.95], ["QC", 46.75, -72.8], ["QC", 48.8, -64.3], ["NB", 45.6, -64.95],
    ["NS", 44.4, -65.2], ["NS", 46.7, -60.6], ["PE", 46.49, -63.4], ["NL", 49.5, -57.9], ["YT", 60.7, -137.5], ["NT", 60, -112.2],
  ]) assert.equal(provinceForPoint(latitude, longitude), province, `${latitude}, ${longitude}`);
});

test("a rate-limited Recreation.gov scan stops instead of asking about every campground", async () => {
  let availabilityCalls = 0;
  clearRecreationGovCache();
  const result = await scanRecreationGov({
    apiKey: "test", region: "OR", startDate: "2027-05-14", endDate: "2027-05-16", concurrency: 1,
    fetchImpl: async (url) => {
      if (new URL(url).hostname === "ridb.recreation.gov") {
        return Response.json({ RECDATA: Array.from({ length: 20 }, (_, index) => ({ FacilityID: String(index + 1), FacilityName: `Camp ${index}`, FacilityTypeDescription: "Campground", Reservable: true, FacilityLatitude: 44, FacilityLongitude: -121 })), METADATA: { RESULTS: { TOTAL_COUNT: 20 } } });
      }
      availabilityCalls += 1;
      return new Response("", { status: 429, headers: { "retry-after": "0" } });
    },
  });
  clearRecreationGovCache();
  assert.equal(result.eligible, 20);
  assert.equal(result.scanned, 0);
  assert.equal(availabilityCalls, 3);
  assert.deepEqual(result.warnings, ["Recreation.gov availability returned 429"]);
});
