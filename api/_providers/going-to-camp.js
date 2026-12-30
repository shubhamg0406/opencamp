import { candidateSearchWindows, chooseBestOpening } from "./search-windows.js";

const CAMP_SITE = -2147483648;
const OVERFLOW_SITE = -2147483647;
const GROUP_SITE = -2147483643;
const NON_GROUP_EQUIPMENT = -32768;

export const GOING_TO_CAMP_PROVIDERS = Object.freeze({
  "parks-canada": {
    key: "parks-canada",
    host: "reservation.pc.gc.ca",
    label: "Parks Canada",
    source: "canada-federal",
    country: "CA",
  },
  "bc-parks": {
    key: "bc-parks",
    host: "camping.bcparks.ca",
    label: "BC Parks",
    source: "bc-parks",
    country: "CA",
    region: "BC",
  },
  "nova-scotia-parks": {
    key: "nova-scotia-parks",
    host: "novascotia.goingtocamp.com",
    label: "Nova Scotia Parks",
    source: "provincial",
    country: "CA",
    region: "NS",
  },
  "manitoba-parks": {
    key: "manitoba-parks",
    host: "manitoba.goingtocamp.com",
    label: "Manitoba Parks",
    source: "provincial",
    country: "CA",
    region: "MB",
  },
  "new-brunswick-parks": {
    key: "new-brunswick-parks",
    host: "parcsnbparks.ca",
    label: "New Brunswick Parks",
    source: "provincial",
    country: "CA",
    region: "NB",
  },
  "newfoundland-labrador-parks": {
    key: "newfoundland-labrador-parks",
    host: "nlcamping.ca",
    label: "Newfoundland and Labrador Parks",
    source: "provincial",
    country: "CA",
    region: "NL",
  },
  "gatineau-park": {
    key: "gatineau-park",
    host: "reservations.ncc-ccn.gc.ca",
    label: "Gatineau Park",
    source: "canada-federal",
    country: "CA",
    region: "QC",
  },
  "long-point-region": {
    key: "long-point-region",
    host: "longpoint.goingtocamp.com",
    label: "Long Point Region Conservation Authority",
    source: "provincial",
    country: "CA",
    region: "ON",
  },
  "st-clair-region": {
    key: "st-clair-region",
    host: "stclair.goingtocamp.com",
    label: "St. Clair Region Conservation Authority",
    source: "provincial",
    country: "CA",
    region: "ON",
  },
  "maitland-valley": {
    key: "maitland-valley",
    host: "maitlandvalley.goingtocamp.com",
    label: "Maitland Valley Conservation Authority",
    source: "provincial",
    country: "CA",
    region: "ON",
  },
  "saugeen-valley": {
    key: "saugeen-valley",
    host: "saugeen.goingtocamp.com",
    label: "Saugeen Valley Conservation Authority",
    source: "provincial",
    country: "CA",
    region: "ON",
  },
  "algonquin-highlands": {
    key: "algonquin-highlands",
    host: "ahtrails.ca",
    label: "Algonquin Highlands",
    source: "provincial",
    country: "CA",
    region: "ON",
  },
  "washington-state-parks": {
    key: "washington-state-parks",
    host: "washington.goingtocamp.com",
    label: "Washington State Parks",
    source: "state",
    country: "US",
    region: "WA",
  },
  "tacoma-power-parks": {
    key: "tacoma-power-parks",
    host: "tacomapower.goingtocamp.com",
    label: "Tacoma Power Parks",
    source: "state",
    country: "US",
    region: "WA",
  },
  "wisconsin-state-parks": {
    key: "wisconsin-state-parks",
    host: "wisconsin.goingtocamp.com",
    label: "Wisconsin State Parks",
    source: "state",
    country: "US",
    region: "WI",
  },
  "michigan-state-parks": {
    key: "michigan-state-parks",
    host: "midnrreservations.com",
    label: "Michigan State Parks",
    source: "state",
    country: "US",
    region: "MI",
  },
});

const ALLOWED_HOSTS = new Set(Object.values(GOING_TO_CAMP_PROVIDERS).map((provider) => provider.host));
const DIRECTORY_TTL_MS = 6 * 60 * 60 * 1000;
const SESSION_TTL_MS = 30 * 60 * 1000;
const directoryCache = new Map();
const sessionCache = new Map();
const equipmentCache = new Map();

function localizedValue(record, key) {
  const values = Array.isArray(record?.localizedValues) ? record.localizedValues : [];
  const localized = values.find((value) => ["en-CA", "en-US"].includes(value.cultureName)) || values[0] || {};
  return String(localized[key] || "").trim();
}

function parseGps(value) {
  const match = String(value || "").match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!match) return {};
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return {};
  return { latitude, longitude };
}

function regionFromLocation(location, provider) {
  if (provider.region) return provider.region;
  const explicit = String(location.regionCode || location.region || "").toUpperCase().replace(/[^A-Z]/g, "");
  if (explicit.length === 2) return explicit;
  const website = localizedValue(location, "website");
  const urlMatch = website.match(/\/(?:pn-np\/)?(ab|bc|mb|nb|nl|ns|nt|nu|on|pe|qc|sk|yt)(?:\/|$)/i);
  return urlMatch?.[1]?.toUpperCase() || "";
}

function isCampground(location) {
  const categories = Array.isArray(location.resourceCategoryIds) ? location.resourceCategoryIds.map(Number) : [];
  return categories.some((category) => [CAMP_SITE, OVERFLOW_SITE, GROUP_SITE].includes(category));
}

export function goingToCampProviderHeaders(provider) {
  return {
    accept: "application/json, text/plain, */*",
    "accept-language": "en-CA,en;q=0.9",
    origin: `https://${provider.host}`,
    referer: `https://${provider.host}/`,
    "sec-fetch-dest": "empty",
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "same-origin",
    "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36",
  };
}

function proxyRequestUrl(provider, upstreamUrl) {
  const secret = process.env.SCANNER_PROXY_SECRET;
  const configuredGateway = String(process.env.GOING_TO_CAMP_GATEWAY_URL || "").trim();
  if (!secret || !configuredGateway) return null;
  const path = upstreamUrl.pathname === "/api/resourceLocation" ? "resource-locations" : upstreamUrl.pathname === "/api/availability/map" ? "availability-map" : upstreamUrl.pathname === "/api/equipment" ? "equipment" : "";
  if (!path) return null;
  let proxy;
  try {
    proxy = new URL(configuredGateway);
  } catch {
    return null;
  }
  if (proxy.protocol !== "https:") return null;
  proxy.searchParams.set("provider", provider.key);
  proxy.searchParams.set("path", path);
  upstreamUrl.searchParams.forEach((value, key) => proxy.searchParams.append(key, value));
  return { url: proxy, secret };
}

function requestProvider(provider, url, signal, fetchImpl, extraHeaders = {}) {
  const proxy = proxyRequestUrl(provider, url);
  if (proxy) {
    return fetchImpl(proxy.url, {
      headers: { accept: "application/json", "x-opencamp-gateway-secret": proxy.secret },
      signal,
    });
  }
  return fetchImpl(url.toString(), { headers: { ...goingToCampProviderHeaders(provider), ...extraHeaders }, signal });
}

function cookieHeaders(responseHeaders) {
  const values = typeof responseHeaders?.getSetCookie === "function"
    ? responseHeaders.getSetCookie()
    : String(responseHeaders?.get?.("set-cookie") || "").split(/,(?=\s*[^;,]+=)/).filter(Boolean);
  const pairs = values.map((value) => value.split(";", 1)[0].trim()).filter(Boolean);
  const xsrfPair = pairs.find((value) => value.startsWith("XSRF-TOKEN="));
  const xsrfToken = xsrfPair ? decodeURIComponent(xsrfPair.slice("XSRF-TOKEN=".length)) : "";
  return pairs.length ? { cookie: pairs.join("; "), ...(xsrfToken ? { "x-xsrf-token": xsrfToken } : {}) } : {};
}

async function providerSession(provider, signal, fetchImpl) {
  const cached = sessionCache.get(provider.key);
  if (cached && Date.now() - cached.fetchedAt < SESSION_TTL_MS) return cached.headers;
  const response = await fetchImpl(`https://${provider.host}/`, {
    headers: goingToCampProviderHeaders(provider),
    redirect: "follow",
    signal,
  });
  if (!response.ok) throw new Error(`${provider.label} session bootstrap returned ${response.status}`);
  const headers = cookieHeaders(response.headers);
  sessionCache.set(provider.key, { fetchedAt: Date.now(), headers });
  return headers;
}

async function fetchJson(provider, pathname, params, signal, fetchImpl) {
  if (!ALLOWED_HOSTS.has(provider.host)) throw new Error("Reservation provider host is not allowed");
  const url = new URL(`https://${provider.host}${pathname}`);
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, Array.isArray(value) ? JSON.stringify(value) : String(value));
  });
  let response = await requestProvider(provider, url, signal, fetchImpl);
  if (response.status === 403) {
    const sessionHeaders = await providerSession(provider, signal, fetchImpl);
    response = await requestProvider(provider, url, signal, fetchImpl, sessionHeaders);
    if (response.status === 403) sessionCache.delete(provider.key);
  }
  if (!response.ok) throw new Error(`${provider.label} returned ${response.status}`);
  const contentType = response.headers?.get?.("content-type") || "application/json";
  if (!contentType.includes("json")) throw new Error(`${provider.label} returned an unexpected response`);
  return response.json();
}

async function providerLocations(provider, signal, fetchImpl) {
  const cached = directoryCache.get(provider.key);
  if (cached && Date.now() - cached.fetchedAt < DIRECTORY_TTL_MS) return cached.locations;
  const payload = await fetchJson(provider, "/api/resourceLocation", {}, signal, fetchImpl);
  const locations = (Array.isArray(payload) ? payload : [])
    .filter((location) => isCampground(location) && Number.isFinite(Number(location.rootMapId)))
    .map((location) => ({
      raw: location,
      resourceLocationId: Number(location.resourceLocationId),
      rootMapId: Number(location.rootMapId),
      name: localizedValue(location, "fullName") || localizedValue(location, "shortName"),
      website: localizedValue(location, "website"),
      region: regionFromLocation(location, provider),
      ...parseGps(location.gpsCoordinates),
    }))
    .filter((location) => Number.isFinite(location.resourceLocationId) && location.name);
  directoryCache.set(provider.key, { fetchedAt: Date.now(), locations });
  return locations;
}

async function providerEquipment(provider, signal, fetchImpl) {
  const cached = equipmentCache.get(provider.key);
  if (cached && Date.now() - cached.fetchedAt < DIRECTORY_TTL_MS) return cached.types;
  const payload = await fetchJson(provider, "/api/equipment", {}, signal, fetchImpl);
  const categories = Array.isArray(payload) ? payload : [];
  const types = categories.flatMap((category) => Array.isArray(category?.subEquipmentCategories) ? category.subEquipmentCategories : [])
    .map((equipment) => ({
      id: Number(equipment.subEquipmentCategoryId),
      name: localizedValue(equipment, "name"),
    }))
    .filter((equipment) => Number.isFinite(equipment.id) && equipment.name);
  equipmentCache.set(provider.key, { fetchedAt: Date.now(), types });
  return types;
}

async function equipmentIdForSiteType(provider, siteType, signal, fetchImpl) {
  if (!siteType || siteType === "Any site") return null;
  const pattern = siteType === "Tent" ? /tent/i : siteType === "RV" ? /\b(rv|trailer|motorhome|camper)\b/i : null;
  if (!pattern) throw new Error(`${provider.label} does not expose a reliable ${siteType} filter`);
  const match = (await providerEquipment(provider, signal, fetchImpl)).find((equipment) => pattern.test(equipment.name));
  if (!match) throw new Error(`${provider.label} does not list a matching ${siteType} equipment type`);
  return match.id;
}

function isAvailable(details) {
  const first = Array.isArray(details) ? details[0] : details;
  return Number(first?.availability) === 0;
}

function availableResourceIds(payload) {
  return Object.entries(payload?.resourceAvailabilities || {})
    .filter(([, details]) => isAvailable(details))
    .map(([resourceId]) => String(resourceId));
}

function availableResourceIdsForWindow(payload, window) {
  return Object.entries(payload?.resourceAvailabilities || {})
    .filter(([, details]) => {
      if (!Array.isArray(details)) return false;
      const stay = details.slice(window.offset, window.offset + window.nights);
      return stay.length === window.nights && stay.every((detail) => Number(detail?.availability) === 0);
    })
    .map(([resourceId]) => String(resourceId));
}

function childMapIds(payload) {
  return Object.keys(payload?.mapLinkAvailabilities || {})
    .map(Number)
    .filter(Number.isFinite);
}

function bookingUrl(provider, location, startDate, endDate, subEquipmentCategoryId) {
  const url = new URL(`https://${provider.host}/create-booking/results`);
  url.searchParams.set("mapId", String(location.rootMapId));
  url.searchParams.set("bookingCategoryId", "0");
  url.searchParams.set("startDate", startDate);
  url.searchParams.set("endDate", endDate);
  url.searchParams.set("isReserving", "true");
  url.searchParams.set("equipmentId", String(NON_GROUP_EQUIPMENT));
  url.searchParams.set("subEquipmentId", subEquipmentCategoryId === null || subEquipmentCategoryId === undefined ? "" : String(subEquipmentCategoryId));
  url.searchParams.set("partySize", "1");
  url.searchParams.set("resourceLocationId", String(location.resourceLocationId));
  return url.toString();
}

async function scanLocation(provider, location, options) {
  const visitedMaps = new Set();
  const windows = candidateSearchWindows(options);
  const resourcesByWindow = new Map(windows.map((window) => [`${window.startDate}|${window.endDate}`, { window, ids: new Set() }]));
  const queue = [location.rootMapId];
  const maximumMaps = 20;

  while (queue.length && visitedMaps.size < maximumMaps) {
    const mapId = queue.shift();
    if (visitedMaps.has(mapId)) continue;
    visitedMaps.add(mapId);
    const payload = await fetchJson(provider, "/api/availability/map", {
      mapId,
      resourceLocationId: location.resourceLocationId,
      bookingCategoryId: 0,
      startDate: options.startDate,
      endDate: options.endDate,
      isReserving: true,
      getDailyAvailability: options.searchMode === "flexible",
      partySize: options.partySize,
      numEquipment: 1,
      equipmentCategoryId: NON_GROUP_EQUIPMENT,
      subEquipmentCategoryId: options.subEquipmentCategoryId,
      filterData: [],
    }, options.signal, options.fetchImpl);
    if (options.searchMode === "flexible") {
      resourcesByWindow.forEach(({ window, ids }) => availableResourceIdsForWindow(payload, window).forEach((id) => ids.add(id)));
    } else {
      const entry = resourcesByWindow.values().next().value;
      availableResourceIds(payload).forEach((id) => entry.ids.add(id));
    }
    childMapIds(payload).forEach((childMapId) => {
      if (!visitedMaps.has(childMapId)) queue.push(childMapId);
    });
  }

  const openings = [...resourcesByWindow.values()].map(({ window, ids }) => ({
    startDate: window.startDate,
    endDate: window.endDate,
    nights: window.nights,
    availableSiteCount: ids.size,
    availableSiteIds: [...ids].slice(0, 25),
  })).filter((opening) => opening.availableSiteCount > 0);
  const bestOpening = chooseBestOpening(openings);

  return {
    id: `live-${provider.key}-${location.resourceLocationId}`,
    provider: provider.key,
    providerLabel: provider.label,
    source: provider.source,
    country: provider.country,
    state: location.region || provider.region || "",
    name: location.name,
    park: location.name.includes(" - ") ? location.name.split(" - ")[0] : provider.label,
    latitude: location.latitude,
    longitude: location.longitude,
    resourceLocationId: location.resourceLocationId,
    mapId: location.rootMapId,
    availableSiteCount: bestOpening?.availableSiteCount || 0,
    availableSiteIds: bestOpening?.availableSiteIds || [],
    openings: openings.slice(0, 12),
    mapsScanned: visitedMaps.size,
    bookingUrl: bookingUrl(provider, location, bestOpening?.startDate || options.startDate, bestOpening?.endDate || options.endDate, options.subEquipmentCategoryId),
    officialUrl: location.website || `https://${provider.host}/`,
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
      results[index] = await mapper(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return results;
}

/**
 * These systems answer ordinary automated requests with a CAPTCHA, so direct checks are off.
 * The code stays in place, and only an explicit GOING_TO_CAMP_DIRECT=on brings it back.
 */
export function directGoingToCampEnabled() {
  return process.env.GOING_TO_CAMP_DIRECT === "on";
}

export async function scanGoingToCamp(providerKey, options = {}) {
  if (!directGoingToCampEnabled()) throw new Error("Direct checks of this reservation system are switched off");
  const provider = GOING_TO_CAMP_PROVIDERS[providerKey];
  if (!provider) throw new Error(`Unsupported reservation provider: ${providerKey}`);
  const fetchImpl = options.fetchImpl || fetch;
  const subEquipmentCategoryId = await equipmentIdForSiteType(provider, options.siteType, options.signal, fetchImpl);
  const locations = await providerLocations(provider, options.signal, fetchImpl);
  const region = String(options.region || "").toUpperCase();
  const matchingLocations = locations
    .filter((location) => !region || !location.region || location.region === region)
    .filter((location) => !options.targetId || String(location.resourceLocationId) === String(options.targetId));
  const offset = options.targetId ? 0 : Math.max(Number(options.offset) || 0, 0);
  const limit = options.targetId ? 1 : Math.min(Math.max(Number(options.limit) || 60, 1), 100);
  const eligible = matchingLocations.slice(offset, offset + limit);
  const warnings = [];
  const scans = await concurrentMap(eligible, Math.min(Math.max(Number(options.concurrency) || 8, 1), 12), async (location) => {
    try {
      return await scanLocation(provider, location, {
        startDate: options.startDate,
        endDate: options.endDate,
        searchMode: options.searchMode,
        minimumNights: options.minimumNights,
        weekendsOnly: options.weekendsOnly,
        subEquipmentCategoryId,
        partySize: Math.min(Math.max(Number(options.partySize) || 1, 1), 50),
        signal: options.signal,
        fetchImpl,
      });
    } catch (error) {
      if (error?.name === "AbortError") throw error;
      warnings.push(`${location.name}: ${error?.message || "availability query failed"}`);
      return null;
    }
  });
  const completed = scans.filter(Boolean);
  return {
    provider: provider.key,
    providerLabel: provider.label,
    eligible: matchingLocations.length,
    batchEligible: eligible.length,
    scanned: completed.length,
    observations: completed,
    matches: completed.filter((facility) => facility.availableSiteCount >= (Number(options.minimumSites) || 1)),
    hasMore: offset + eligible.length < matchingLocations.length,
    nextOffset: offset + eligible.length < matchingLocations.length ? offset + limit : null,
    warnings,
  };
}

export function clearGoingToCampCache() {
  directoryCache.clear();
  sessionCache.clear();
  equipmentCache.clear();
}
