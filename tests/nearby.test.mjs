import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import liveAvailabilityHandler from "../api/live-availability.js";
import gatewayHandler from "../api/going-to-camp-gateway.js";
import { clearFeedState, officialBookingUrl } from "../api/_providers/campsage-feed.js";
import { GOING_TO_CAMP_PROVIDERS } from "../api/_providers/going-to-camp.js";
import { emailAlertSupport } from "../src/lib/emailAlerts.js";
import { officialCheck } from "../src/lib/officialBooking.js";
import { beyondFeed, CANADIAN_PROVINCES, checkedAge, filtersNotApplied, matchingWindows, NEAR_STATES, placesIn, roundCoordinate } from "../src/lib/nearby.js";

// Invented responses in the feed's format. Every campground, time, position and booking number is made up;
// only the official booking hosts are real, because the tests check them.
const fixture = async (name) => JSON.parse(await readFile(new URL(`./fixtures/feed-${name}.json`, import.meta.url)));
const realFetch = globalThis.fetch;
const realError = console.error;
let calls;

beforeEach(() => {
  for (const name of ["GOING_TO_CAMP_DIRECT", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"]) delete process.env[name];
  process.env.CAMPSAGE_FEED = "on";
  clearFeedState();
  calls = [];
  console.error = () => {};
});
afterEach(() => { globalThis.fetch = realFetch; console.error = realError; });

function answer(make) {
  globalThis.fetch = async (url, options) => {
    calls.push({ url: new URL(url), options });
    return make();
  };
}

async function search(query, handler = liveAvailabilityHandler) {
  const response = {
    statusCode: 200, headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await handler({ method: "GET", query }, response);
  return response;
}

const BANFF = { source: "nearby", lat: "51.1784", lng: "-115.5708", radius: "60", startDate: "2027-01-08", endDate: "2027-01-10" };

test("a nearby search makes one honest, rounded, bounded and cached request", async () => {
  const body = await fixture("rockies");
  answer(() => Response.json(body));
  const first = await search(BANFF);
  await search(BANFF);
  assert.equal(calls.length, 1);
  const { url, options } = calls[0];
  assert.equal(url.origin + url.pathname, "https://campsage.app/camp/api/v1/open");
  assert.deepEqual(Object.fromEntries(url.searchParams), { lat: "51.2", lng: "-115.6", radius: "60", limit: "50", nights: "2" });
  assert.match(options.headers["user-agent"], /^OpenCamp\//);
  assert.ok(options.signal);
  assert.equal(first.statusCode, 200);
  assert.match(first.headers["Cache-Control"], /s-maxage=300/);
  assert.equal(first.body.mode, "openings-seen-earlier");
  assert.equal(first.body.attribution, body.attribution);
  assert.equal(first.body.caveat, body.caveat);
  assert.equal(first.body.oldestCheck, body.data_checked_utc);
  // A position with two decimals stands for a whole park, so its distance must not be shown as real.
  assert.equal(first.body.facilities.find((item) => item.name.startsWith("Made-up Lake")).approximateLocation, true);
  assert.equal(first.body.facilities.find((item) => item.name.startsWith("Pretend Mountain")).approximateLocation, false);
  // Nothing here may be read as a live scan or a full campground.
  assert.equal(first.body.observations, undefined);
  assert.equal(first.body.coverage, undefined);
  for (const facility of [...first.body.facilities, ...first.body.otherDates]) {
    assert.ok(facility.checkedAt);
    // Alberta's booking pages aren't linked, so its records carry no link and the app uses the government page.
    if (facility.state === "AB" && facility.source === "provincial") assert.match(officialCheck(facility).url, /^https:\/\/www\.albertaparks\.ca\//);
    else assert.ok(officialBookingUrl(facility.bookingUrl));
    assert.equal(facility.availableSiteCount, undefined);
  }
});

test("an exact stay needs one window covering every night", async () => {
  const windows = [{ start: "2027-01-02", nights: 3 }, { start: "2027-01-05", nights: 4 }];
  const stay = (startDate, endDate) => matchingWindows(windows, { startDate, endDate }).length;
  assert.equal(stay("2027-01-02", "2027-01-05"), 1);
  assert.equal(stay("2027-01-03", "2027-01-05"), 1);
  assert.equal(stay("2027-01-03", "2027-01-06"), 0, "two back-to-back windows may be different sites");
  assert.equal(stay("2027-01-01", "2027-01-03"), 0);
  assert.equal(stay("2027-01-08", "2027-01-10"), 0);

  answer(async () => Response.json(await fixture("rockies")));
  const { body } = await search({ ...BANFF, startDate: "2027-01-08", endDate: "2027-01-11" });
  assert.ok(body.facilities.every((item) => item.name !== "Imaginary River Provincial Recreation Area"));
  assert.ok(body.otherDates.some((item) => item.name === "Imaginary River Provincial Recreation Area" && !item.listMayBeCut));
});

test("a flexible search stays inside the range, and weekends start on a Friday", () => {
  const windows = [{ start: "2027-01-01", nights: 20 }];
  assert.deepEqual(matchingWindows(windows, { startDate: "2027-01-05", endDate: "2027-01-09", searchMode: "flexible", minimumNights: 2 }), [{ startDate: "2027-01-05", endDate: "2027-01-09", nights: 4 }]);
  assert.deepEqual(matchingWindows(windows, { startDate: "2027-01-05", endDate: "2027-01-17", searchMode: "flexible", minimumNights: 2, weekendsOnly: true }).map((item) => item.startDate), ["2027-01-08", "2027-01-15"]);
  assert.deepEqual(matchingWindows(windows, { startDate: "2027-01-20", endDate: "2027-01-25", searchMode: "flexible", minimumNights: 2 }), []);
});

test("booking links are only kept for known official hosts", async () => {
  for (const bad of ["https://campsage.app/x", "http://reservation.pc.gc.ca/", "https://reservation.pc.gc.ca.evil.example/", "https://a@reservation.pc.gc.ca/", "javascript:alert(1)", undefined]) assert.equal(officialBookingUrl(bad), "");
  for (const name of ["rockies", "lakes", "coast"]) for (const result of (await fixture(name)).results) assert.equal(Boolean(officialBookingUrl(result.book_url)), !result.book_url.startsWith("https://shop.albertaparks.ca/"), result.book_url);
  const body = await fixture("rockies");
  body.results.forEach((result) => { result.book_url = "https://evil.example/"; });
  answer(() => Response.json(body));
  const response = await search(BANFF);
  assert.ok([...response.body.facilities, ...response.body.otherDates].every((item) => item.bookingUrl === ""));
});

test("a response of 50 results is reported as possibly cut off", async () => {
  const body = await fixture("rockies");
  body.results = Array.from({ length: 50 }, (_, index) => ({ ...body.results[0], id: `x-${index}` }));
  answer(() => Response.json(body));
  assert.equal((await search(BANFF)).body.cutOff, true);
  clearFeedState();
  answer(async () => Response.json(await fixture("lakes")));
  assert.equal((await search(BANFF)).body.cutOff, false);
});

test("a 429 pauses every search, and failures are never shown as no openings", async () => {
  answer(() => new Response("", { status: 429, headers: { "retry-after": "120" } }));
  const refused = await search(BANFF);
  assert.equal(refused.statusCode, 429);
  assert.equal(refused.body.facilities, undefined);
  assert.equal((await search({ ...BANFF, lat: "49.3" })).statusCode, 429);
  assert.equal(calls.length, 1, "no second request while paused");

  for (const broken of [() => new Response("", { status: 503 }), () => Response.json({}), () => new Response("<html>"), () => { throw new Error("offline"); }]) {
    clearFeedState();
    answer(broken);
    const down = await search(BANFF);
    assert.equal(down.statusCode, 502);
    assert.match(down.body.error, /nothing was checked/);
    assert.equal(down.headers["Cache-Control"], "no-store");
  }
});

test("our own cap stays below the feed's 30 requests a minute", async () => {
  answer(() => Response.json({ results: [] }));
  const codes = [];
  for (let index = 0; index < 25; index += 1) codes.push((await search({ ...BANFF, lat: String(45 + index / 5) })).statusCode);
  assert.equal(calls.length, 20);
  assert.equal(codes.filter((code) => code === 429).length, 5);
});

test("places outside Canada and unlisted distances are not passed on", async () => {
  answer(() => Response.json({ results: [] }));
  assert.equal((await search({ ...BANFF, lat: "34", lng: "-118" })).statusCode, 400);
  assert.equal((await search({ ...BANFF, lat: "" })).statusCode, 400);
  assert.equal(calls.length, 0);
  assert.equal((await search({ ...BANFF, lat: "39.51", lng: "-79.32" })).statusCode, 200, "Maryland");
  calls.length = 0;
  await search({ ...BANFF, radius: "5000" });
  assert.equal(calls[0].url.searchParams.get("radius"), "60");
});

test("blocked reservation systems and the gateway are off by default", async () => {
  answer(() => { throw new Error("must not be contacted"); });
  const response = await search({ country: "CA", region: "BC", startDate: "2027-01-08", endDate: "2027-01-10" });
  assert.equal(calls.length, 0);
  assert.deepEqual(response.body.facilities, []);
  assert.match(response.body.warnings.join(" "), /Parks Canada.*weren't checked/);
  const request = new Request("https://opencamp.test/api/going-to-camp-gateway?provider=parks-canada&path=equipment");
  assert.equal((await gatewayHandler(request)).status, 404);
  assert.equal(calls.length, 0);
});

test("Maryland, which moved to Aspira, is never scanned or linked to its booking site", async () => {
  assert.equal(Object.values(GOING_TO_CAMP_PROVIDERS).some(({ region }) => region === "MD"), false);
  assert.equal(officialBookingUrl("https://parkreservations.maryland.gov/x"), "");
  assert.equal(new URL(officialCheck({ id: "campsage-1", source: "state", state: "MD", name: "Assateague" }).url).hostname, "dnr.maryland.gov");
  answer(() => Response.json({ RECDATA: [] }));
  const { body } = await search({ country: "US", region: "MD", startDate: "2027-01-08", endDate: "2027-01-10" });
  assert.match(body.warnings.join(" "), /Maryland State Parks isn't connected/);
});

test("Parks on blocked systems stay out of email alerts", () => {
  for (const [provider] of Object.keys(GOING_TO_CAMP_PROVIDERS).map((key) => [key])) assert.equal(emailAlertSupport({ provider, targetId: "1" }).supported, false);
  assert.equal(emailAlertSupport({ provider: "campsage", targetId: "1" }).supported, false);
});

test("every province offers a starting place, and ages and limits read plainly", () => {
  for (const province of [...CANADIAN_PROVINCES, ...NEAR_STATES]) assert.ok(placesIn(province).length, province);
  assert.equal(roundCoordinate(43.6532), 43.7);
  const now = Date.parse("2027-01-01T12:00:00Z");
  assert.equal(checkedAge("2027-01-01T09:00:00Z", now), "checked 3 hours ago");
  assert.equal(checkedAge("2026-12-29T12:00:00Z", now), "checked 3 days ago");
  assert.equal(checkedAge("", now), "check time not given");
  assert.equal(beyondFeed("2027-04-01", new Date(now)), true);
  assert.equal(beyondFeed("2027-02-01", new Date(now)), false);
  assert.deepEqual(filtersNotApplied({ siteType: "Tent", minimumSites: 3 }), ["site type", "group size"]);
});

test("the feed stays silent unless it is switched on", async () => {
  for (const value of [undefined, "", "off", "1"]) {
    if (value === undefined) delete process.env.CAMPSAGE_FEED; else process.env.CAMPSAGE_FEED = value;
    const response = await search(BANFF);
    assert.equal(response.statusCode, 404);
  }
  assert.equal(calls.length, 0);
});
