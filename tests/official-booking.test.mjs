import assert from "node:assert/strict";
import test from "node:test";
import { canadaDirectoryFallback } from "../src/data/directoryCampgrounds.js";
import { BC_PARK_BOOKING } from "../src/data/bcParkBooking.js";
import { hasStateChecks, officialCheck, regionChecks, stayToCheck, withStay } from "../src/lib/officialBooking.js";

const stay = { startDate: "2099-06-18", endDate: "2099-06-20" };
const query = (check) => Object.fromEntries(new URL(check.url).searchParams);
const PROVINCES = ["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"];

test("A BC park opens its own search with the stay filled in", () => {
  const check = officialCheck({ id: "bc-parks-1", source: "bc-parks", organization: "BC Parks", state: "BC", name: "Alice Lake Park", bookingUrl: "https://bcparks.ca/alice-lake-park/" }, { stay, party: 3 });
  const url = new URL(check.url);
  assert.equal(url.origin + url.pathname, "https://camping.bcparks.ca/create-booking/results");
  assert.deepEqual(query(check), { resourceLocationId: "-2147483647", mapId: "-2147483648", searchTabGroupId: "0", bookingCategoryId: "0", startDate: "2099-06-18", endDate: "2099-06-20", nights: "2", isReserving: "true" });
  assert.match(check.note, /Fills in the park and Jun 18 to Jun 20/);
  assert.doesNotMatch(check.note, /people/, "BC Parks has no party-size field");
  assert.match(check.note, /up to 3 months ahead/);
  assert.equal(check.alert.name, "Notify Me");
});

test("A BC park without a published booking link goes to its own page and promises no alert", () => {
  const check = officialCheck({ source: "bc-parks", state: "BC", name: "Somewhere", bookingUrl: "https://bcparks.ca/not-a-listed-park/" }, { stay });
  assert.equal(check.url, "https://bcparks.ca/not-a-listed-park/");
  assert.equal(check.bookable, false);
  assert.equal(check.alert, null);
});

test("Parks Canada fills in dates and people, and the park only where its number is known", () => {
  const known = officialCheck({ source: "canada-federal", state: "AB", name: "Tunnel Mountain Village II" }, { stay, party: 3 });
  assert.equal(query(known).resourceLocationId, "-2147483648");
  assert.equal(query(known).peopleCapacityCategoryCounts, "[[-32767,null,3,null]]");
  const other = officialCheck({ source: "canada-federal", state: "AB", name: "Two Jack Lakeside" }, { stay, party: 1 });
  assert.equal(query(other).resourceLocationId, undefined);
  assert.equal(query(other).mapId, "-2147483575");
  assert.match(other.note, /1 person.*choose Two Jack Lakeside/);
});

test("Every province has an official route, and unconfirmed alerts aren't claimed", () => {
  for (const province of PROVINCES) {
    const [own, federal] = regionChecks(province, { stay, party: 2 });
    assert.equal(federal.operator, "Parks Canada");
    assert.equal(new URL(own.url).protocol, "https:");
    assert.equal(Boolean(own.alert), ["AB", "BC", "MB", "NB", "NS", "ON", "SK"].includes(province), province);
  }
  assert.equal(query(regionChecks("ON", { stay, party: 4 })[0]).peopleCapacityCategoryCounts, "[[-32768,null,4,null]]");
  assert.equal(query(regionChecks("NL")[0]).searchTabGroupId, "3");
  assert.equal(query(regionChecks("MB")[0]).startDate, undefined);
});

test("Alberta and Saskatchewan open government pages, never the Aspira booking hosts", () => {
  for (const record of canadaDirectoryFallback.filter(({ province }) => ["AB", "SK"].includes(province))) {
    assert.doesNotMatch(`${officialCheck(record, { stay }).url} ${record.officialUrl}`, /shop\.albertaparks\.ca|parks\.saskatchewan\.ca|aspira/);
  }
});

test("Every curated Canadian campground has an official check", () => {
  for (const record of canadaDirectoryFallback) assert.ok(officialCheck(record, { stay }), record.name);
});

test("Private and municipal campgrounds aren't sent to a parks agency", () => {
  assert.equal(officialCheck({ source: "private", state: "ON", name: "Near Killbear Provincial Park" }), null);
  assert.equal(officialCheck({ source: "provincial", state: "ON", name: "Town Campground", organization: "Ontario parks", park: "Ontario public park system" }), null);
});

test("Washington, Wisconsin, Michigan and Maryland state parks open their own official sites", () => {
  const hosts = { WA: ["washington.goingtocamp.com", "tacomapower.goingtocamp.com"], WI: ["wisconsin.goingtocamp.com"], MI: ["midnrreservations.com"], MD: ["dnr.maryland.gov"] };
  for (const [state, expected] of Object.entries(hosts)) {
    const checks = regionChecks(state, { stay, party: 3 });
    assert.deepEqual(checks.map((check) => new URL(check.url).hostname), expected, state);
    assert.equal(checks.every((check) => Boolean(check.alert)), state !== "MD");
    assert.equal(officialCheck({ source: "state", state, name: "Example State Park" }, { stay }).operator, checks[0].operator);
    // Recreation.gov campgrounds are scanned live, and private ones aren't the state's.
    assert.equal(officialCheck({ source: "federal", state, name: "Example State Park" }), null);
    assert.equal(officialCheck({ source: "private", state, name: "Near Example State Park" }), null);
    assert.equal(officialCheck({ source: "state", state, name: "Town Campground", organization: "State or public park operator", park: `${state} public park system` }), null);
  }
  const [washington] = regionChecks("WA", { stay, party: 3 });
  assert.deepEqual(query(washington), { mapId: "-2147483335", searchTabGroupId: "0", bookingCategoryId: "0", isReserving: "true", startDate: "2099-06-18", endDate: "2099-06-20", nights: "2", peopleCapacityCategoryCounts: "[[-32767,null,3,null]]" });
  assert.equal(officialCheck({ source: "state", state: "WA", name: "Taidnapam Park" }).operator, "Tacoma Power Parks");
  assert.equal(officialCheck({ source: "state", state: "OR", name: "Example State Park" }), null);
  assert.equal(hasStateChecks("OR"), false);
});

test("An alert is suggested only once bookings are open", () => {
  const soon = new Date(Date.now() + 80 * 86400000).toISOString().slice(0, 10);
  const next = new Date(Date.now() + 82 * 86400000).toISOString().slice(0, 10);
  assert.equal(regionChecks("MI", { stay: stayOf(soon, next) })[0].canAlert, true);
  assert.equal(regionChecks("MI", { stay })[0].canAlert, false);
  assert.equal(regionChecks("NL", { stay: stayOf(soon, next) })[0].canAlert, false);
});

test("The stay used in a link is always one real future stay", () => {
  const today = "2026-12-29";
  assert.deepEqual(stayToCheck({ dateFrom: "2027-06-18", dateTo: "2027-06-20" }, today), stayOf("2027-06-18", "2027-06-20"));
  assert.deepEqual(stayToCheck({ dateFrom: "2027-06-14", dateTo: "2027-06-30", flexible: true, nights: 3 }, today), { startDate: "2027-06-14", endDate: "2027-06-17", firstFit: true });
  assert.deepEqual(stayToCheck({ dateFrom: "2027-06-14", dateTo: "2027-06-30", weekendsOnly: true, nights: 2 }, today), { startDate: "2027-06-18", endDate: "2027-06-20", firstFit: true });
  assert.equal(stayToCheck({ dateFrom: "2026-06-18", dateTo: "2026-06-20" }, today), null);
  assert.equal(stayToCheck({ dateFrom: "2027-06-18", dateTo: "" }, today), null);
  assert.equal(stayToCheck({ dateFrom: "2027-06-14", dateTo: "2027-06-15", weekendsOnly: true, nights: 2 }, today), null);
});

test("Published BC booking numbers are complete pairs", () => {
  assert.ok(Object.keys(BC_PARK_BOOKING).length > 100);
  for (const pair of Object.values(BC_PARK_BOOKING)) assert.ok(pair.length === 2 && pair.every((value) => Number.isInteger(value) && value < 0));
});

test("A link from the feed opens on the visitor's stay, and other links are untouched", () => {
  const changed = new URL(withStay("https://reservation.pc.gc.ca/create-booking/results?resourceLocationId=-5&startDate=2026-12-20&endDate=2026-12-21&nights=1", stay, 3)).searchParams;
  assert.deepEqual([changed.get("resourceLocationId"), changed.get("startDate"), changed.get("endDate"), changed.get("nights"), changed.get("peopleCapacityCategoryCounts")], ["-5", "2099-06-18", "2099-06-20", "2", "[[-32767,null,3,null]]"]);
  for (const link of ["https://www.sepaq.com/x?startDate=1", "https://reservation.pc.gc.ca/other", ""]) assert.equal(withStay(link, stay, 3), link);
});

function stayOf(startDate, endDate) {
  return { startDate, endDate };
}
