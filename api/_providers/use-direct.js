import { CLIENT_NAME, candidateSearchWindows, chooseBestOpening, datesForStay } from "./search-windows.js";

export const USE_DIRECT_PROVIDERS = Object.freeze({
  "alabama-state-parks": { key: "alabama-state-parks", label: "Alabama State Parks", state: "AL", baseUrl: "https://alabamardr.usedirect.com", rdrPath: "alabamardr/", bookingUrl: "https://www.reservealapark.com/AlabamaWebHome/Facilities/SearchViewUnitAvailabity.aspx" },
  "reserve-california": { key: "reserve-california", label: "ReserveCalifornia", state: "CA", baseUrl: "https://california-rdr.prod.cali.rd12.recreation-management.tylerapp.com", rdrPath: "", bookingUrl: "https://www.reservecalifornia.com" },
  "florida-state-parks": { key: "florida-state-parks", label: "Florida State Parks", state: "FL", baseUrl: "https://floridardr.usedirect.com", rdrPath: "FloridaRDR/", bookingUrl: "https://www.reserve.floridastateparks.org/Web" },
  "ohio-state-parks": { key: "ohio-state-parks", label: "Ohio State Parks", state: "OH", baseUrl: "https://ohiordr.usedirect.com", rdrPath: "ohiordr/", bookingUrl: "https://www.ohiostateparks.com/OhioCampWeb" },
  "virginia-state-parks": { key: "virginia-state-parks", label: "Virginia State Parks", state: "VA", baseUrl: "https://prod-va-rdr.recreation-management.tylerapp.com", rdrPath: "virginiardr/", bookingUrl: "https://reservevaparks.com/Web" },
  "arizona-state-parks": { key: "arizona-state-parks", label: "Arizona State Parks", state: "AZ", baseUrl: "https://azrdr.usedirect.com", rdrPath: "azrdr/", bookingUrl: "https://azstateparks.com/reserve" },
  "missouri-state-parks": { key: "missouri-state-parks", label: "Missouri State Parks", state: "MO", baseUrl: "https://msprdr.usedirect.com", rdrPath: "msprdr/", bookingUrl: "https://icampmo1.usedirect.com/MSPWeb" },
  "minnesota-state-parks": { key: "minnesota-state-parks", label: "Minnesota State Parks", state: "MN", baseUrl: "https://mnrdr.usedirect.com", rdrPath: "minnesotardr/", bookingUrl: "https://reservemn.usedirect.com/MinnesotaWeb" },
});

const ALLOWED_HOSTS = new Set(Object.values(USE_DIRECT_PROVIDERS).map((provider) => new URL(provider.baseUrl).hostname));
const METADATA_TTL_MS = 12 * 60 * 60 * 1000;
const metadataCache = new Map();

function apiUrl(provider, path) {
  const url = new URL(`${provider.baseUrl}/${provider.rdrPath}${path}`);
  if (!ALLOWED_HOSTS.has(url.hostname)) throw new Error("State reservation provider host is not allowed");
  return url;
}

function headers(provider) {
  return {
    accept: "application/json, text/plain, */*",
    "content-type": "application/json",
    origin: provider.baseUrl,
    referer: `${provider.baseUrl}/`,
    "user-agent": CLIENT_NAME,
  };
}

async function fetchJson(provider, path, options, fetchImpl) {
  const response = await fetchImpl(apiUrl(provider, path), { ...options, headers: { ...headers(provider), ...(options?.headers || {}) } });
  if (!response.ok) throw new Error(`${provider.label} returned ${response.status}`);
  return response.json();
}

async function providerMetadata(provider, signal, fetchImpl) {
  const cached = metadataCache.get(provider.key);
  if (cached && Date.now() - cached.fetchedAt < METADATA_TTL_MS) return cached.value;
  const [places, facilities] = await Promise.all([
    fetchJson(provider, "rdr/fd/places", { signal }, fetchImpl),
    fetchJson(provider, "rdr/fd/facilities", { signal }, fetchImpl),
  ]);
  const placesById = new Map((Array.isArray(places) ? places : []).map((place) => [Number(place.PlaceId), place]));
  const value = (Array.isArray(facilities) ? facilities : [])
    .filter((facility) => facility.AllowWebBooking !== false && Number.isFinite(Number(facility.FacilityId)))
    .map((facility) => ({
      id: Number(facility.FacilityId),
      placeId: Number(facility.PlaceId),
      name: String(facility.Name || facility.ShortName || "").trim(),
      place: placesById.get(Number(facility.PlaceId)) || {},
    }))
    .filter((facility) => facility.name);
  metadataCache.set(provider.key, { fetchedAt: Date.now(), value });
  return value;
}

function dateToProviderFormat(value) {
  const [year, month, day] = value.split("-");
  return `${month}-${day}-${year}`;
}

function unitCoversStay(unit, dates) {
  const slices = Object.values(unit?.Slices || {});
  return dates.every((date) => slices.some((slice) => String(slice.Date || "").startsWith(date) && slice.IsFree === true && slice.IsBlocked !== true && slice.IsWalkin !== true));
}

function bookingUrl(provider, facility) {
  if (provider.key === "reserve-california") return `${provider.bookingUrl}/park/${facility.placeId}/${facility.id}`;
  return provider.bookingUrl;
}

async function scanFacility(provider, facility, options) {
  const payload = await fetchJson(provider, "rdr/search/grid", {
    method: "POST",
    signal: options.signal,
    body: JSON.stringify({
      StartDate: dateToProviderFormat(options.startDate),
      WebOnly: true,
      EndDate: dateToProviderFormat(options.endDate),
      UnitSort: "orderby",
      InSeasonOnly: true,
      FacilityId: facility.id,
    }),
  }, options.fetchImpl);
  const units = Object.values(payload?.Facility?.Units || {});
  const openings = candidateSearchWindows(options).map((window) => {
    const available = units.filter((unit) => unitCoversStay(unit, datesForStay(window.startDate, window.endDate)));
    return {
      startDate: window.startDate,
      endDate: window.endDate,
      nights: window.nights,
      availableSiteCount: available.length,
      availableSiteIds: available.slice(0, 25).map((unit) => String(unit.UnitId)),
      availableSiteLabels: available.slice(0, 25).map((unit) => ({
        site: String(unit.Name || unit.ShortName || unit.UnitId),
        loop: String(unit.UnitCategoryName || ""),
      })),
    };
  }).filter((opening) => opening.availableSiteCount > 0);
  const bestOpening = chooseBestOpening(openings);
  const latitude = Number(payload?.Facility?.Latitude);
  const longitude = Number(payload?.Facility?.Longitude);
  return {
    id: `live-${provider.key}-${facility.id}`,
    provider: provider.key,
    providerLabel: provider.label,
    source: "state",
    country: "US",
    state: provider.state,
    name: facility.name,
    park: String(facility.place.Name || facility.place.City || provider.label),
    latitude: Number.isFinite(latitude) && latitude !== 0 ? latitude : undefined,
    longitude: Number.isFinite(longitude) && longitude !== 0 ? longitude : undefined,
    facilityId: facility.id,
    placeId: facility.placeId,
    availableSiteCount: bestOpening?.availableSiteCount || 0,
    availableSiteIds: bestOpening?.availableSiteIds || [],
    availableSiteLabels: bestOpening?.availableSiteLabels || [],
    openings: openings.slice(0, options.maximumOpenings || 12),
    sitesReported: units.length,
    bookingUrl: bookingUrl(provider, facility),
    officialUrl: bookingUrl(provider, facility),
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

export async function scanUseDirect(providerKey, options = {}) {
  const provider = USE_DIRECT_PROVIDERS[providerKey];
  if (!provider) throw new Error(`Unsupported state reservation provider: ${providerKey}`);
  if (options.siteType && options.siteType !== "Any site") throw new Error(`${provider.label} does not expose a reliable ${options.siteType} filter`);
  const fetchImpl = options.fetchImpl || fetch;
  const allFacilities = await providerMetadata(provider, options.signal, fetchImpl);
  const matchingFacilities = options.targetId
    ? allFacilities.filter((facility) => String(facility.id) === String(options.targetId))
    : allFacilities;
  const offset = options.targetId ? 0 : Math.max(Number(options.offset) || 0, 0);
  const limit = options.targetId ? 1 : Math.min(Math.max(Number(options.limit) || 60, 1), 100);
  const facilities = matchingFacilities.slice(offset, offset + limit);
  const warnings = [];
  const scans = await concurrentMap(facilities, Math.min(Math.max(Number(options.concurrency) || 8, 1), 12), async (facility) => {
    try {
      return await scanFacility(provider, facility, { ...options, fetchImpl });
    } catch (error) {
      if (error?.name === "AbortError") throw error;
      warnings.push(`${facility.name}: ${error?.message || "availability query failed"}`);
      return null;
    }
  });
  const completed = scans.filter(Boolean);
  return {
    provider: provider.key,
    providerLabel: provider.label,
    eligible: matchingFacilities.length,
    batchEligible: facilities.length,
    scanned: completed.length,
    observations: completed,
    matches: completed.filter((facility) => facility.availableSiteCount >= (Number(options.minimumSites) || 1)),
    hasMore: offset + facilities.length < matchingFacilities.length,
    nextOffset: offset + facilities.length < matchingFacilities.length ? offset + limit : null,
    warnings,
  };
}

/** Looks up one campground's official name, for emails that must not repeat visitor-supplied text. */
export async function describeUseDirectFacility(providerKey, facilityId, { signal, fetchImpl = fetch } = {}) {
  const provider = USE_DIRECT_PROVIDERS[providerKey];
  const facility = (await providerMetadata(provider, signal, fetchImpl)).find((item) => String(item.id) === String(facilityId));
  if (!facility) return null;
  const park = String(facility.place.Name || "").trim();
  return { name: park && !facility.name.includes(park) ? `${facility.name}, ${park}` : facility.name, bookingUrl: bookingUrl(provider, facility) };
}

export function clearUseDirectCache() {
  metadataCache.clear();
}

export const useDirectInternals = { dateToProviderFormat, stayDates: datesForStay, unitCoversStay };
