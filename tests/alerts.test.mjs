import assert from "node:assert/strict";
import test from "node:test";
import alertsHandler, { WATCH_LIMITS } from "../api/alerts.js";
import scanHandler, { compareWithPrevious } from "../api/scan-watches.js";
import statusHandler, { typicalGapMinutes } from "../api/status.js";
import { alertTarget, describeAlertDelay, emailAlertSupport } from "../src/lib/emailAlerts.js";

const ENV = {
  UPSTASH_REDIS_REST_URL: "https://redis.test",
  UPSTASH_REDIS_REST_TOKEN: "redis-token",
  RESEND_API_KEY: "resend-key",
  ALERT_FROM_EMAIL: "OpenCamp <alerts@mail.example>",
  ALERTS_SECRET: "a-test-secret-that-is-long-enough-to-use",
  CRON_SECRET: "cron-secret",
  PUBLIC_BASE_URL: "https://opencamp.test",
};

const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

function createResponse() {
  return {
    statusCode: 200, headers: {}, body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
  };
}

/** The few Redis commands the app uses, held in memory. */
function fakeRedis() {
  const data = new Map();
  const set = (name) => data.get(name) || data.set(name, new Set()).get(name);
  const commands = {
    GET: (name) => data.get(name) ?? null,
    MGET: (...names) => names.map((name) => data.get(name) ?? null),
    SET: (name, value, ...options) => {
      if (options.includes("NX") && data.has(name)) return null;
      data.set(name, value);
      return "OK";
    },
    DEL: (...names) => names.filter((name) => data.delete(name)).length,
    EXISTS: (name) => Number(data.has(name)),
    INCR: (name) => data.set(name, (data.get(name) || 0) + 1).get(name),
    DECR: (name) => data.set(name, (data.get(name) || 0) - 1).get(name),
    EXPIRE: () => 1,
    SADD: (name, ...values) => { values.forEach((value) => set(name).add(value)); return values.length; },
    SREM: (name, ...values) => values.filter((value) => set(name).delete(value)).length,
    SMEMBERS: (name) => [...set(name)],
    SCARD: (name) => set(name).size,
    LPUSH: (name, value) => data.set(name, [value, ...(data.get(name) || [])]).get(name).length,
    LTRIM: (name, start, end) => { data.set(name, (data.get(name) || []).slice(start, end + 1)); return "OK"; },
    LRANGE: (name, start, end) => (data.get(name) || []).slice(start, end + 1),
  };
  return { data, run: (list) => list.map(([name, ...args]) => ({ result: commands[name](...args) })) };
}

async function withAlerts(run, env = {}) {
  const settings = { ...ENV, ...env };
  const previousEnv = Object.fromEntries(Object.keys(settings).map((name) => [name, process.env[name]]));
  const previousFetch = globalThis.fetch;
  const previousError = console.error;
  Object.assign(process.env, settings);
  console.error = () => undefined;
  const world = { redis: fakeRedis(), mail: [], mailStatus: 200, open: false, sites: true, upstreamStatus: 200, availabilityCalls: 0 };
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(String(input));
    if (url.hostname === "redis.test") return Response.json(world.redis.run(JSON.parse(options.body)));
    if (url.hostname === "api.resend.com") {
      if (world.mailStatus !== 200) return Response.json({}, { status: world.mailStatus });
      world.mail.push({ ...JSON.parse(options.body), key: options.headers["idempotency-key"] });
      return Response.json({ id: "sent" });
    }
    if (url.pathname.startsWith("/api/camps/campgrounds/")) return Response.json({ campground: { facility_name: "Official Name Campground" } });
    if (url.pathname.startsWith("/api/camps/availability/")) {
      world.availabilityCalls += 1;
      if (world.upstreamStatus !== 200) return Response.json({}, { status: world.upstreamStatus });
      const availabilities = Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`${day(index)}T00:00:00Z`, world.open ? "Available" : "Reserved"]));
      return Response.json({ campsites: world.sites ? { 1: { site: "1", campsite_type: "TENT", availabilities } } : {} });
    }
    throw new Error(`Unexpected request to ${url}`);
  };

  world.post = async (body, { ip = "198.51.100.1", query = {} } = {}) => {
    const response = createResponse();
    await alertsHandler({ method: "POST", headers: { "x-real-ip": ip }, query, body }, response);
    return response;
  };
  world.subscribe = (extra = {}, options) => world.post({
    action: "subscribe", email: "camper@mail.example", provider: "recreation-gov", targetId: "231987", dateFrom: day(10), dateTo: day(12), ...extra,
  }, options);
  world.link = (kind, mail = world.mail.at(-1)) => mail.text.match(new RegExp(`#${kind}=(\\S+)`))?.[1];
  world.confirmed = async (extra, options) => {
    assert.equal((await world.subscribe(extra, options)).statusCode, 202);
    return world.post({ action: "confirm", token: world.link("confirm") });
  };
  world.scan = async () => {
    const response = createResponse();
    await scanHandler({ method: "POST", headers: { authorization: "Bearer cron-secret" } }, response);
    return response;
  };
  try {
    await run(world);
  } finally {
    globalThis.fetch = previousFetch;
    console.error = previousError;
    Object.entries(previousEnv).forEach(([name, value]) => {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    });
  }
}

test("without the free services, email alerts report themselves as off", () => withAlerts(async (world) => {
  const response = await world.subscribe();
  assert.equal(response.statusCode, 503);
  assert.equal(response.body.mode, "browser-only");
}, { ALERTS_SECRET: "" }));

test("nothing is watched until the address is confirmed", () => withAlerts(async (world) => {
  assert.equal((await world.subscribe()).statusCode, 202);
  assert.equal(world.mail.length, 1);
  await world.scan();
  assert.equal(world.availabilityCalls, 0);

  const confirmed = await world.post({ action: "confirm", token: world.link("confirm") });
  assert.equal(confirmed.body.confirmed, true);
  assert.equal((await world.post({ action: "confirm", token: world.link("confirm") })).body.confirmed, true);
  await world.scan();
  assert.equal(world.availabilityCalls > 0, true);
}));

test("emails never repeat text supplied by whoever signed up", () => withAlerts(async (world) => {
  await world.subscribe({ campgroundName: "Buy pills", name: "Buy pills", bookingUrl: "https://evil.example" });
  assert.match(world.mail[0].text, /Official Name Campground/);
  assert.doesNotMatch(JSON.stringify(world.mail[0]), /pills|evil/);
}));

test("invalid sign-ups are refused before any email is sent", () => withAlerts(async (world) => {
  for (const extra of [
    { email: "nope" }, { email: "a@b.example,c@d.example" }, { dateTo: "" }, { dateFrom: day(-2) }, { dateFrom: day(12), dateTo: day(10) },
    { dateTo: day(30) }, { minimumSites: 21 }, { minimumSites: "many" }, { flexible: true, nights: 9 }, { siteType: "Castle" }, { targetId: "../1" },
    { provider: "bc-parks" }, { provider: "reserve-california", siteType: "Tent" }, { provider: "constructor" },
  ]) assert.equal((await world.subscribe(extra)).statusCode, 400, JSON.stringify(extra));
  assert.equal((await world.subscribe({ website: "http://bot" })).statusCode, 202);
  assert.equal(world.mail.length, 0);
}));

test("the first check only records what is open; an alert needs a closed-to-open change", () => withAlerts(async (world) => {
  await world.confirmed();
  world.open = true;
  assert.equal((await world.scan()).body.emailed, 0, "already open at the first check");
  world.open = false;
  await world.scan();
  world.open = true;
  assert.equal((await world.scan()).body.emailed, 1);
  assert.equal((await world.scan()).body.emailed, 0, "still open, so no repeat");
  assert.equal(world.mail.length, 2);
  assert.match(world.mail[1].subject, /Site open at Official Name/);
  world.open = false;
  await world.scan();
  world.open = true;
  assert.equal((await world.scan()).body.emailed, 1, "a second real opening");
  assert.notEqual(world.mail[1].key, world.mail[2].key);
}));

test("outages and failed emails cause neither false alerts nor lost ones", () => withAlerts(async (world) => {
  await world.confirmed();
  world.open = true;
  await world.scan();
  world.sites = false;
  await world.scan();
  world.sites = true;
  assert.equal((await world.scan()).body.emailed, 0, "one empty answer is not a closure");
  world.upstreamStatus = 500;
  assert.equal((await world.scan()).body.failed, 1);
  world.upstreamStatus = 200;
  assert.equal((await world.scan()).body.emailed, 0, "an error is not a closure");

  world.open = false;
  await world.scan();
  world.open = true;
  world.mailStatus = 500;
  assert.equal((await world.scan()).body.emailed, 0);
  world.mailStatus = 200;
  assert.equal((await world.scan()).body.emailed, 1, "retried on the next run");
}));

test("a flexible watch reports only the dates that newly opened", () => {
  const opening = (startDate) => ({ startDate, endDate: "x", availableSiteCount: 1 });
  const first = compareWithPrevious(null, { openings: [opening("a")] });
  assert.deepEqual(first.fresh, []);
  const second = compareWithPrevious(first.next, { openings: [opening("a"), opening("b")] });
  assert.deepEqual(second.fresh.map((item) => item.startDate), ["b"]);
});

test("watches on the same campground share one request", () => withAlerts(async (world) => {
  await world.confirmed();
  await world.confirmed({ email: "other@mail.example" });
  const months = new Set([day(10).slice(0, 7), day(11).slice(0, 7)]).size;
  assert.equal((await world.scan()).body.checked, 2);
  assert.equal(world.availabilityCalls, months);
}));

test("sign-ups are limited per address, per connection, per person and overall", () => withAlerts(async (world) => {
  for (let count = 0; count < WATCH_LIMITS.signupsPerEmailPerDay; count += 1) await world.confirmed({}, { ip: `10.0.0.${count}` });
  assert.equal((await world.subscribe({}, { ip: "10.0.1.1" })).statusCode, 429);

  const statuses = [];
  for (let count = 0; count <= WATCH_LIMITS.signupsPerIpPerHour; count += 1) statuses.push((await world.subscribe({ email: `p${count}@mail.example` }, { ip: "10.9.9.9" })).statusCode);
  assert.equal(statuses.at(-1), 429);
  assert.equal(statuses.filter((status) => status === 202).length, WATCH_LIMITS.signupsPerIpPerHour);

  for (const name of [...world.redis.data.keys()].filter((name) => name.includes(":limit:"))) world.redis.data.delete(name);
  await world.confirmed();
  await world.confirmed();
  assert.equal((await world.confirmed()).statusCode, 409, "a sixth alert for one person");

  const active = world.redis.data.get("opencamp:alerts:active");
  for (let count = 0; count < WATCH_LIMITS.total; count += 1) active.add(`filler-${count}`);
  assert.equal((await world.subscribe({ email: "late@mail.example" })).statusCode, 503);
}));

test("a burst of sign-ups cannot use up the emails kept for alerts", () => withAlerts(async (world) => {
  const statuses = [];
  for (let count = 0; count < 32; count += 1) statuses.push((await world.subscribe({ email: `p${count}@mail.example` }, { ip: `10.1.0.${count}` })).statusCode);
  assert.equal(statuses.filter((status) => status === 202).length, 30);
  assert.equal(statuses.at(-1), 503);
}));

test("the private link lists and removes only its owner's alerts", () => withAlerts(async (world) => {
  await world.confirmed();
  await world.confirmed({ email: "other@mail.example" });
  assert.equal((await world.post({ action: "send-link", email: "camper@mail.example" })).statusCode, 202);
  const token = world.link("manage");
  const listed = await world.post({ action: "manage", token });
  assert.equal(listed.body.watches.length, 1);
  assert.equal(JSON.stringify(listed.body).includes("@"), false);

  const otherId = [...world.redis.data.get("opencamp:alerts:active")].find((id) => id !== listed.body.watches[0].id);
  await world.post({ action: "manage", token, remove: otherId });
  assert.equal(world.redis.data.get("opencamp:alerts:active").size, 2);
  assert.equal((await world.post({ action: "manage", token, remove: listed.body.watches[0].id })).body.watches.length, 0);
  assert.equal((await world.post({ action: "manage", token: `${token.slice(0, -2)}xx` })).statusCode, 400);
  assert.equal((await world.post({ action: "manage", token: world.link("stop") })).statusCode, 400, "tokens work for one purpose only");

  const before = world.mail.length;
  const unknown = await world.post({ action: "send-link", email: "stranger@mail.example" }, { ip: "10.2.2.2" });
  assert.equal(unknown.statusCode, 202);
  assert.equal(world.mail.length, before);
}));

test("one-click unsubscribe works from the mail header, and a block holds", () => withAlerts(async (world) => {
  await world.confirmed();
  const header = world.mail[0].headers;
  assert.equal(header["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  const token = new URL(header["List-Unsubscribe"].slice(1, -1)).searchParams.get("unsubscribe");
  const response = await world.post("List-Unsubscribe=One-Click", { query: { unsubscribe: token } });
  assert.equal(response.body.stopped, true);
  await world.scan();
  assert.equal(world.availabilityCalls, 0);

  await world.post({ action: "stop", token, block: true });
  const sent = world.mail.length;
  assert.equal((await world.subscribe()).statusCode, 202);
  assert.equal(world.mail.length, sent);
}));

test("opening a link never changes anything by itself", () => withAlerts(async () => {
  const response = createResponse();
  await alertsHandler({ method: "GET", headers: {}, query: { unsubscribe: "x" } }, response);
  assert.equal(response.statusCode, 405);
}));

test("a resend.dev sender can only reach the owner", () => withAlerts(async (world) => {
  assert.equal((await world.subscribe()).statusCode, 403);
  assert.equal((await world.subscribe({ email: "owner@mail.example" })).statusCode, 202);
}, { ALERT_FROM_EMAIL: "OpenCamp <onboarding@resend.dev>", ALERT_OWNER_EMAIL: "owner@mail.example" }));

test("scans need the scheduler's secret, and overlapping runs are skipped", () => withAlerts(async (world) => {
  for (const headers of [{}, { "user-agent": "vercel-cron/1.0" }, { authorization: "Bearer wrong" }]) {
    const response = createResponse();
    await scanHandler({ method: "GET", headers }, response);
    assert.equal(response.statusCode, 401);
  }
  world.redis.data.set("opencamp:alerts:scan-lock", "other");
  assert.equal((await world.scan()).body.mode, "already-running");
}));

test("a system that asks us to slow down is left alone for the rest of the run", () => withAlerts(async (world) => {
  await world.confirmed();
  await world.confirmed({ dateFrom: day(10), dateTo: day(11), email: "b@mail.example" });
  await world.confirmed({ dateFrom: day(10), dateTo: day(11), email: "c@mail.example" });
  world.upstreamStatus = 403;
  assert.equal((await world.scan()).body.failed, 3);
  assert.equal(world.availabilityCalls <= 2 * 2, true);
}));

test("the alert time shown to people is measured from real runs", () => withAlerts(async (world) => {
  await world.scan();
  await world.scan();
  const response = createResponse();
  await statusHandler({ method: "GET" }, response);
  assert.equal(response.body.alerts.enabled, true);
  assert.equal(response.body.alerts.everyMinutes, 1);

  const now = Date.parse("2027-01-01T12:00:00Z");
  const ago = (minutes) => new Date(now - minutes * 60000).toISOString();
  assert.equal(typicalGapMinutes([ago(5), ago(35), ago(65)], now), 30);
  assert.equal(typicalGapMinutes([ago(600), ago(630), ago(660)], now), 600, "stopped checks are not reported as frequent");
  assert.equal(typicalGapMinutes([ago(5)], now), null);
  assert.match(describeAlertDelay({ lastScanAt: ago(5), everyMinutes: 30 }), /every 30 minutes/);
  assert.match(describeAlertDelay({}), /no measured/);
}));

test("records resolve to the reservation system that can be checked", () => {
  assert.deepEqual(alertTarget({ id: "place-federal-ridb-232447" }), { provider: "recreation-gov", targetId: "232447" });
  assert.deepEqual(alertTarget({ id: "watchman-232445", bookingUrl: "https://www.recreation.gov/camping/campgrounds/232445/availability" }), { provider: "recreation-gov", targetId: "232445" });
  assert.deepEqual(alertTarget({ provider: "reserve-california", facilityId: 327 }), { provider: "reserve-california", targetId: "327" });
  assert.equal(emailAlertSupport(alertTarget({ id: "place-bc-parks-1", bookingUrl: "https://bcparks.ca/x" })).supported, false);
  assert.match(emailAlertSupport({ provider: "parks-canada", targetId: "1" }).reason, /blocks automated checks/);
});
