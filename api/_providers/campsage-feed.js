import { CANADIAN_PROVINCES, FEED_MAX_RESULTS, FEED_WINDOWS_PER_CAMPGROUND, matchingWindows, roundCoordinate } from "../../src/lib/nearby.js";
import { storageConfigured, takeAllowance } from "../_alerts/redis.js";
import { GOING_TO_CAMP_PROVIDERS } from "./going-to-camp.js";
import { CLIENT_NAME } from "./search-windows.js";

// Documented at https://campsage.app/camp/api: free, no key, 30 requests a minute, cacheable for
// 5 minutes, nearby searches only. One search makes one request; never tile an area with it.
const FEED = "https://campsage.app/camp/api/v1/open";
const CACHE_MS = 5 * 60 * 1000;
const REQUESTS_PER_MINUTE = 20;
const TIMEOUT_MS = 12000;

// Alberta's and Maryland's booking pages are left out: they are Aspira's, whose terms ask for permission before anyone links to them.
const BOOKING_HOSTS = new Set([
  ...Object.values(GOING_TO_CAMP_PROVIDERS).map((provider) => provider.host),
  "reservations.ontarioparks.ca", "www.sepaq.com",
  "www.recreation.gov", "www.reserveohio.com", "www.reservecalifornia.com", "newyorkstateparks.reserveamerica.com",
  "pennsylvaniastateparks.reserveamerica.com", "oregonstateparks.reserveamerica.com",
]);

/** Off unless the deployment asks for it. The pages are built to work without this feed. */
export function feedEnabled() {
  return process.env.CAMPSAGE_FEED === "on";
}

const cache = new Map();
let recentRequests = [];
let pausedUntil = 0;

export class FeedError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const BUSY = "The list of openings seen earlier is getting too many requests right now. Try again in a minute.";
const DOWN = "The source for openings seen earlier isn't answering, so nothing was checked. Try again later.";

export function officialBookingUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.port && BOOKING_HOSTS.has(url.hostname) ? url.toString() : "";
  } catch {
    return "";
  }
}

async function claimRequest(now) {
  if (now < pausedUntil) throw new FeedError(BUSY, 429);
  recentRequests = recentRequests.filter((time) => now - time < 60000);
  if (recentRequests.length >= REQUESTS_PER_MINUTE) throw new FeedError(BUSY, 429);
  recentRequests.push(now);
  // Several server instances can run at once. With storage connected they share one count.
  if (!storageConfigured()) return;
  const allowed = await takeAllowance(`feed:${Math.floor(now / 60000)}`, REQUESTS_PER_MINUTE, 120).catch(() => true);
  if (!allowed) throw new FeedError(BUSY, 429);
}

async function requestFeed(url, fetchImpl) {
  await claimRequest(Date.now());
  let response;
  let data;
  try {
    response = await fetchImpl(url, { headers: { accept: "application/json", "user-agent": CLIENT_NAME }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (response.ok) data = await response.json();
  } catch {
    throw new FeedError(DOWN, 502);
  }
  if (response.status === 429) {
    const seconds = Number(response.headers.get("retry-after"));
    pausedUntil = Date.now() + Math.min(Math.max(seconds || 60, 60), 900) * 1000;
    throw new FeedError(BUSY, 429);
  }
  if (!Array.isArray(data?.results)) throw new FeedError(DOWN, 502);
  return data;
}

function readFeed(url, fetchImpl) {
  const now = Date.now();
  for (const [name, entry] of cache) if (now - entry.at >= CACHE_MS) cache.delete(name);
  const cached = cache.get(url);
  if (cached) return cached.data;
  const data = requestFeed(url, fetchImpl);
  cache.set(url, { at: now, data });
  data.catch(() => cache.delete(url));
  return data;
}

function sourceOf(result, bookingUrl) {
  if (/^Parks Canada\b/.test(result.region || "")) return "canada-federal";
  if (bookingUrl.startsWith("https://www.recreation.gov/")) return "federal";
  return !result.state || CANADIAN_PROVINCES.has(result.state) ? "provincial" : "state";
}

function normalize(result) {
  const latitude = Number(result.lat);
  const longitude = Number(result.lng);
  const windows = (Array.isArray(result.openings) ? result.openings : [])
    .filter((opening) => /^\d{4}-\d{2}-\d{2}$/.test(opening?.start) && Number.isInteger(opening.nights) && opening.nights > 0 && opening.nights < 1000);
  if (!result.id || !result.name || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  const bookingUrl = officialBookingUrl(result.book_url);
  return {
    id: `campsage-${String(result.id).slice(0, 80)}`,
    name: String(result.name).slice(0, 160),
    park: String(result.region || "").slice(0, 160),
    state: /^[A-Z]{2}$/.test(result.state) ? result.state : "",
    source: sourceOf(result, bookingUrl),
    latitude,
    longitude,
    // Some campgrounds carry only a rounded point for the whole park, which can be 50 km out.
    approximateLocation: [latitude, longitude].every((value) => Number(value.toFixed(2)) === value),
    groupOnly: result.group_only === true,
    checkedAt: Number.isNaN(Date.parse(result.checked_utc)) ? "" : result.checked_utc,
    bookingUrl,
    windows,
  };
}

/** One nearby search of CampSage's public feed. These are openings it saw earlier, never live results. */
export async function searchOpeningsNear(options, fetchImpl = fetch) {
  const nights = options.searchMode === "flexible" ? options.minimumNights : options.nights;
  const url = new URL(FEED);
  url.searchParams.set("lat", String(roundCoordinate(options.latitude)));
  url.searchParams.set("lng", String(roundCoordinate(options.longitude)));
  url.searchParams.set("radius", String(options.radius));
  url.searchParams.set("limit", String(FEED_MAX_RESULTS));
  url.searchParams.set("nights", String(nights));
  const data = await readFeed(url.toString(), fetchImpl);

  const facilities = [];
  const otherDates = [];
  data.results.map(normalize).filter(Boolean).forEach(({ windows, ...facility }) => {
    const openings = matchingWindows(windows, options);
    if (openings.length) facilities.push({ ...facility, openings });
    // Listed, but not for this stay. A full set of windows may have crowded the right one out.
    else if (windows.length) otherDates.push({ ...facility, listMayBeCut: windows.length >= FEED_WINDOWS_PER_CAMPGROUND });
  });
  return {
    facilities,
    otherDates,
    listed: data.results.length,
    cutOff: data.results.length >= FEED_MAX_RESULTS,
    oldestCheck: Number.isNaN(Date.parse(data.data_checked_utc)) ? "" : data.data_checked_utc,
    attribution: String(data.attribution || "").slice(0, 600),
    caveat: String(data.caveat || "").slice(0, 600),
  };
}

export function clearFeedState() {
  cache.clear();
  recentRequests = [];
  pausedUntil = 0;
}
