import { CLIENT_NAME, candidateSearchWindows, chooseBestOpening, datesForStay } from "./search-windows.js";

const RIDB_ENDPOINT = "https://ridb.recreation.gov/api/v1/facilities";
const AVAILABILITY_HOST = "www.recreation.gov";
const RIDB_PAGE_SIZE = 50;
const RIDB_MAX_RECORDS = 500;
const DIRECTORY_TTL_MS = 6 * 60 * 60 * 1000;
const directoryCache = new Map();
const UNAVAILABLE_STATUSES = new Set([
  "Reserved",
  "Not Available",
  "Not Reservable",
  "Not Reservable Management",
  "Not Available Cutoff",
  "Lottery",
  "Open",
  "NYR",
  "Closed",
]);

function ridbUrl(offset, state) {
  const url = new URL(RIDB_ENDPOINT);
  url.searchParams.set("query", "campground");
  url.searchParams.set("activity", "9");
  url.searchParams.set("state", state);
  url.searchParams.set("limit", String(RIDB_PAGE_SIZE));
  url.searchParams.set("offset", String(offset));
  url.searchParams.set("full", "false");
  return url;
}

async function fetchRidbPage(apiKey, offset, state, signal, fetchImpl) {
  const response = await fetchImpl(ridbUrl(offset, state), {
    headers: { accept: "application/json", apikey: apiKey },
    signal,
  });
  if (!response.ok) throw new Error(`Recreation.gov directory returned ${response.status}`);
  return response.json();
}

function normalizeFacility(record, state) {
  const id = String(record.FacilityID || "").trim();
  const name = String(record.FacilityName || "").trim();
  const latitude = Number(record.FacilityLatitude);
  const longitude = Number(record.FacilityLongitude);
  if (!id || !name || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return {
    id,
    name,
    state,
    latitude,
    longitude,
    parent: record.FacilityTypeDescription || "Federal campground",
    reservable: record.Reservable !== false,
  };
}

async function fetchFacilities(apiKey, state, signal, fetchImpl) {
  const cached = directoryCache.get(state);
  if (cached && Date.now() - cached.fetchedAt < DIRECTORY_TTL_MS) return cached.value;
  const first = await fetchRidbPage(apiKey, 0, state, signal, fetchImpl);
  const firstRecords = first.RECDATA || [];
  const total = Number(first.METADATA?.RESULTS?.TOTAL_COUNT ?? first.METADATA?.RESULTS?.total_count ?? firstRecords.length) || firstRecords.length;
  const offsets = [];
  for (let offset = RIDB_PAGE_SIZE; offset < Math.min(total, RIDB_MAX_RECORDS); offset += RIDB_PAGE_SIZE) offsets.push(offset);
  const remaining = await Promise.all(offsets.map((offset) => fetchRidbPage(apiKey, offset, state, signal, fetchImpl)));
  const unique = new Map();
  [...firstRecords, ...remaining.flatMap((page) => page.RECDATA || [])].forEach((record) => {
    const facility = normalizeFacility(record, state);
    if (facility?.reservable) unique.set(facility.id, facility);
  });
  const value = { facilities: [...unique.values()], total, capped: total > RIDB_MAX_RECORDS };
  directoryCache.set(state, { fetchedAt: Date.now(), value });
  return value;
}

function requestedNights(startDate, endDate) {
  const dates = [];
  const cursor = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  while (cursor < end) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function requestedMonths(nights) {
  return [...new Set(nights.map((date) => `${date.slice(0, 7)}-01T00:00:00.000Z`))];
}

function statusForDate(site, date) {
  const match = Object.entries(site?.availabilities || {}).find(([key]) => key.startsWith(date));
  return match?.[1];
}

function siteCoversStay(site, nights) {
  return nights.every((date) => {
    const status = statusForDate(site, date);
    return Boolean(status) && !UNAVAILABLE_STATUSES.has(status);
  });
}

function siteMatchesType(site, siteType) {
  if (!siteType || siteType === "Any site") return true;
  const type = String(site?.campsite_type || "").toUpperCase();
  if (siteType === "Tent") return type.includes("TENT");
  if (siteType === "RV") return /\b(RV|TRAILER|MOTORHOME|CAMPER)\b/.test(type);
  if (siteType === "Electric") return type.includes("ELECTRIC") && !type.includes("NONELECTRIC");
  if (siteType === "Group") return type.includes("GROUP");
  if (siteType === "Cabin / Yurt") return /\b(CABIN|YURT)\b/.test(type);
  return false;
}

async function fetchMonth(facilityId, month, signal, fetchImpl, attempt = 0) {
  const url = new URL(`https://${AVAILABILITY_HOST}/api/camps/availability/campground/${encodeURIComponent(facilityId)}/month`);
  url.searchParams.set("start_date", month);
  const response = await fetchImpl(url, {
    headers: {
      accept: "application/json, text/plain, */*",
      referer: "https://www.recreation.gov/",
      "user-agent": CLIENT_NAME,
    },
    signal,
  });
  if (response.status === 429 && attempt < 2) {
    const retryAfterSeconds = Number(response.headers?.get?.("retry-after"));
    const delayMs = Number.isFinite(retryAfterSeconds)
      ? Math.min(Math.max(retryAfterSeconds * 1000, 0), 2000)
      : 300 * (attempt + 1);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    signal?.throwIfAborted?.();
    return fetchMonth(facilityId, month, signal, fetchImpl, attempt + 1);
  }
  if (!response.ok) throw new Error(`Recreation.gov availability returned ${response.status}`);
  return response.json();
}

async function scanFacility(facility, options) {
  const searchDates = datesForStay(options.startDate, options.endDate);
  const months = requestedMonths(searchDates);
  const payloads = await Promise.all(months.map((month) => fetchMonth(facility.id, month, options.signal, options.fetchImpl)));
  const sites = new Map();
  payloads.forEach((payload) => Object.entries(payload?.campsites || {}).forEach(([id, site]) => {
    const existing = sites.get(id);
    sites.set(id, existing ? { ...existing, availabilities: { ...(existing.availabilities || {}), ...(site.availabilities || {}) } } : site);
  }));
  const openings = candidateSearchWindows(options).map((window) => {
    const availableSites = [...sites.entries()].filter(([, site]) => siteMatchesType(site, options.siteType) && siteCoversStay(site, datesForStay(window.startDate, window.endDate)));
    return {
      startDate: window.startDate,
      endDate: window.endDate,
      nights: window.nights,
      availableSiteCount: availableSites.length,
      availableSiteIds: availableSites.slice(0, 25).map(([id]) => id),
      availableSiteLabels: availableSites.slice(0, 25).map(([id, site]) => ({
        site: String(site?.site || id),
        loop: String(site?.loop || ""),
      })),
    };
  }).filter((opening) => opening.availableSiteCount > 0);
  const bestOpening = chooseBestOpening(openings);
  const booking = new URL(`https://www.recreation.gov/camping/campgrounds/${facility.id}/availability`);
  booking.searchParams.set("start", bestOpening?.startDate || options.startDate);
  booking.searchParams.set("end", bestOpening?.endDate || options.endDate);
  return {
    id: `live-recreation-gov-${facility.id}`,
    provider: "recreation-gov",
    providerLabel: "Recreation.gov",
    source: "federal",
    country: "US",
    state: facility.state,
    name: facility.name,
    park: facility.parent,
    latitude: facility.latitude,
    longitude: facility.longitude,
    facilityId: facility.id,
    availableSiteCount: bestOpening?.availableSiteCount || 0,
    availableSiteIds: bestOpening?.availableSiteIds || [],
    availableSiteLabels: bestOpening?.availableSiteLabels || [],
    openings: openings.slice(0, options.maximumOpenings || 12),
    sitesReported: sites.size,
    bookingUrl: booking.toString(),
    officialUrl: booking.toString(),
    availabilityKnown: true,
    availabilitySource: "live",
  };
}

async function concurrentMap(items, concurrency, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return results;
}

export async function scanRecreationGov(options = {}) {
  const apiKey = options.apiKey || process.env.RIDB_API_KEY;
  if (!options.knownFacility && !apiKey) throw new Error("RIDB_API_KEY is not configured");
  if (!options.knownFacility && !/^[A-Z]{2}$/.test(options.region || "")) throw new Error("A U.S. state is required for Recreation.gov scanning");
  const fetchImpl = options.fetchImpl || fetch;
  const directory = options.knownFacility
    ? { facilities: [options.knownFacility] }
    : await fetchFacilities(apiKey, options.region, options.signal, fetchImpl);
  const matchingFacilities = options.targetId
    ? directory.facilities.filter((facility) => String(facility.id) === String(options.targetId))
    : directory.facilities;
  const offset = options.targetId ? 0 : Math.max(Number(options.offset) || 0, 0);
  const limit = options.targetId ? 1 : Math.min(Math.max(Number(options.limit) || 60, 1), 100);
  const facilities = matchingFacilities.slice(offset, offset + limit);
  const warnings = [];
  // Once Recreation.gov asks us to slow down, the rest of this batch is left alone.
  let refusal = "";
  const scans = await concurrentMap(facilities, Math.min(Math.max(Number(options.concurrency) || 4, 1), 6), async (facility) => {
    if (refusal) return null;
    try {
      return await scanFacility(facility, { ...options, fetchImpl });
    } catch (error) {
      if (error?.name === "AbortError") throw error;
      if (/returned (403|429)$/.test(error?.message || "")) {
        if (!refusal) warnings.push(error.message);
        refusal = error.message;
        return null;
      }
      warnings.push(`${facility.name}: ${error?.message || "availability query failed"}`);
      return null;
    }
  });
  const completed = scans.filter(Boolean);
  return {
    provider: "recreation-gov",
    providerLabel: "Recreation.gov",
    eligible: matchingFacilities.length,
    batchEligible: facilities.length,
    scanned: completed.length,
    observations: completed,
    matches: completed.filter((facility) => facility.availableSiteCount >= (Number(options.minimumSites) || 1)),
    hasMore: offset + facilities.length < matchingFacilities.length,
    nextOffset: offset + facilities.length < matchingFacilities.length ? offset + limit : null,
    warnings: directory.capped ? [`Recreation.gov directory query was capped at ${RIDB_MAX_RECORDS} records.`, ...warnings] : warnings,
  };
}

/** Looks up one campground's official name, for emails that must not repeat visitor-supplied text. */
export async function describeRecreationGovFacility(facilityId, { signal, fetchImpl = fetch } = {}) {
  const response = await fetchImpl(`https://${AVAILABILITY_HOST}/api/camps/campgrounds/${encodeURIComponent(facilityId)}`, {
    headers: { accept: "application/json", "user-agent": CLIENT_NAME },
    signal,
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Recreation.gov returned ${response.status}`);
  const name = String((await response.json())?.campground?.facility_name || "").trim();
  return name ? { name, bookingUrl: `https://www.recreation.gov/camping/campgrounds/${facilityId}` } : null;
}

export function clearRecreationGovCache() {
  directoryCache.clear();
}

export const recreationGovInternals = { requestedNights, requestedMonths, siteCoversStay, siteMatchesType };
