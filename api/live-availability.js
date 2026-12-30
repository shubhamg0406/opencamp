import { DEFAULT_RADIUS, inSearchArea, RADIUS_CHOICES } from "../src/lib/nearby.js";
import { feedEnabled, searchOpeningsNear } from "./_providers/campsage-feed.js";
import { directGoingToCampEnabled, GOING_TO_CAMP_PROVIDERS, scanGoingToCamp } from "./_providers/going-to-camp.js";
import { scanRecreationGov } from "./_providers/recreation-gov.js";
import { scanUseDirect, USE_DIRECT_PROVIDERS } from "./_providers/use-direct.js";
import { adaptEdgeRequest, hasNodeResponse } from "./_providers/edge-response.js";

export const config = { runtime: "edge", regions: ["yul1"] };

const CANADIAN_REGIONS = new Set(["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"]);
const US_REGIONS = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
]);

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function dateDifference(first, second) {
  return Math.round((new Date(`${second}T00:00:00Z`) - new Date(`${first}T00:00:00Z`)) / 86400000);
}

function providersFor(country, region, requested) {
  if (requested) return requested.split(",").map((key) => key.trim()).filter((key) => key === "recreation-gov" || GOING_TO_CAMP_PROVIDERS[key] || USE_DIRECT_PROVIDERS[key]);
  if (country === "US") {
    const matches = Object.values(GOING_TO_CAMP_PROVIDERS).filter((provider) => provider.country === "US" && provider.region === region);
    const useDirect = Object.values(USE_DIRECT_PROVIDERS).find((provider) => provider.state === region);
    return ["recreation-gov", ...matches.map((provider) => provider.key), ...(useDirect ? [useDirect.key] : [])];
  }
  const provincial = Object.values(GOING_TO_CAMP_PROVIDERS)
    .filter((provider) => provider.country === "CA" && provider.key !== "parks-canada" && provider.region === region)
    .map((provider) => provider.key);
  return ["parks-canada", ...provincial];
}

/** Openings another service saw earlier, for the systems OpenCamp can't check itself. */
async function nearbyOpenings(request, response, stay) {
  if (!feedEnabled()) return response.status(404).json({ error: "Openings from other services are switched off here. Check the official booking sites." });
  const latitude = Number.parseFloat(request.query?.lat);
  const longitude = Number.parseFloat(request.query?.lng);
  if (!inSearchArea(latitude, longitude)) return response.status(400).json({ error: "This search covers Canada, Washington, Wisconsin, Michigan and Maryland. Choose a place there." });
  const requestedRadius = Number(request.query?.radius);
  const radius = RADIUS_CHOICES.includes(requestedRadius) ? requestedRadius : DEFAULT_RADIUS;
  try {
    const result = await searchOpeningsNear({ ...stay, latitude, longitude, radius });
    response.setHeader("Cache-Control", "public, max-age=0, s-maxage=300");
    return response.status(200).json({ mode: "openings-seen-earlier", source: "CampSage", radius, ...result });
  } catch (error) {
    console.error(JSON.stringify({ level: "error", message: "Nearby openings search failed", route: "/api/live-availability", status: error?.status || 500 }));
    response.setHeader("Cache-Control", "no-store");
    return response.status(error?.status || 500).json({ error: error?.status ? error.message : "The search for openings seen earlier failed. Try again shortly." });
  }
}

export default async function handler(request, response) {
  if (!hasNodeResponse(response)) return adaptEdgeRequest(handler, request);
  const requestStartedAt = Date.now();
  const requestId = request.headers?.["x-vercel-id"] || request.headers?.get?.("x-vercel-id") || "local";
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    return response.status(405).json({ error: "Method not allowed" });
  }

  const startDate = String(request.query?.startDate || "");
  const endDate = String(request.query?.endDate || "");
  if (!validDate(startDate) || !validDate(endDate)) return response.status(400).json({ error: "Valid startDate and endDate are required" });
  const searchMode = String(request.query?.searchMode || "exact") === "flexible" ? "flexible" : "exact";
  const rangeDays = dateDifference(startDate, endDate);
  const minimumNights = Math.min(Math.max(Number(request.query?.minimumNights) || 1, 1), 14);
  const weekendsOnly = searchMode === "flexible" && ["1", "true"].includes(String(request.query?.weekendsOnly || ""));
  const requestedSiteType = String(request.query?.siteType || "Any site");
  const siteType = ["Any site", "Tent", "RV", "Electric", "Group", "Cabin / Yurt"].includes(requestedSiteType) ? requestedSiteType : "Any site";
  if (searchMode === "exact" && (rangeDays < 1 || rangeDays > 14)) return response.status(400).json({ error: "The stay must be between 1 and 14 nights" });
  if (searchMode === "flexible" && (rangeDays < minimumNights || rangeDays > 60)) return response.status(400).json({ error: "A flexible search window must be between the minimum stay and 60 days" });

  if (request.query?.source === "nearby") return nearbyOpenings(request, response, { startDate, endDate, searchMode, minimumNights, weekendsOnly, nights: rangeDays });

  const country = String(request.query?.country || "CA").toUpperCase() === "US" ? "US" : "CA";
  const region = String(request.query?.region || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2);
  if (region && !((country === "CA" ? CANADIAN_REGIONS : US_REGIONS).has(region))) return response.status(400).json({ error: "Unsupported state or province" });
  const requestedKeys = providersFor(country, region, String(request.query?.provider || ""));
  const providerKeys = requestedKeys.filter((key) => !GOING_TO_CAMP_PROVIDERS[key] || directGoingToCampEnabled());
  const notChecked = requestedKeys
    .filter((key) => !providerKeys.includes(key))
    .map((key) => `${GOING_TO_CAMP_PROVIDERS[key].label} doesn't allow automated checks, so its campgrounds weren't checked.`);
  if (region === "MD" && !request.query?.provider) notChecked.push("Maryland State Parks isn't connected, so its campgrounds weren't checked.");
  const targetId = String(request.query?.targetId || "").replace(/[^0-9-]/g, "").slice(0, 30);
  const offset = targetId ? 0 : Math.max(Number(request.query?.offset) || 0, 0);
  const limit = targetId ? 1 : Math.min(Math.max(Number(request.query?.limit) || 60, 1), 100);
  console.log(JSON.stringify({ level: "info", message: "Live availability scan started", route: "/api/live-availability", requestId, country, region, startDate, endDate, searchMode, minimumNights, weekendsOnly, providerKeys }));
  if (!providerKeys.length) return response.status(200).json({
    mode: "live-availability",
    facilities: [],
    coverage: { providers: [], eligible: 0, scanned: 0, matches: 0 },
    warnings: notChecked.length ? notChecked : [`Live scanning is not connected for ${region || country} yet.`],
    fetchedAt: new Date().toISOString(),
  });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 55000);
  try {
    const settled = await Promise.allSettled(providerKeys.map((providerKey) => {
      const scanner = providerKey === "recreation-gov"
        ? scanRecreationGov
        : USE_DIRECT_PROVIDERS[providerKey]
          ? scanUseDirect.bind(null, providerKey)
          : scanGoingToCamp.bind(null, providerKey);
      return scanner({
      startDate,
      endDate,
      searchMode,
      minimumNights,
      weekendsOnly,
      siteType,
      region,
      minimumSites: Math.min(Math.max(Number(request.query?.minimumSites) || 1, 1), 20),
      partySize: Math.min(Math.max(Number(request.query?.partySize) || 1, 1), 50),
      targetId,
      // A saved campground can be checked by id alone when its state is unknown.
      ...(providerKey === "recreation-gov" && targetId && !region ? { knownFacility: { id: targetId, name: "", state: "" } } : {}),
      offset,
      limit,
      signal: controller.signal,
      });
    }));
    const successful = settled.filter((result) => result.status === "fulfilled").map((result) => result.value);
    const failures = settled.filter((result) => result.status === "rejected").map((result) => result.reason?.message || "A reservation provider failed");
    const facilities = successful.flatMap((result) => result.matches);
    const observations = successful.flatMap((result) => result.observations || []).map((facility) => ({
      id: facility.id,
      provider: facility.provider,
      providerLabel: facility.providerLabel,
      source: facility.source,
      country: facility.country,
      state: facility.state,
      name: facility.name,
      park: facility.park,
      latitude: facility.latitude,
      longitude: facility.longitude,
      facilityId: facility.facilityId,
      resourceLocationId: facility.resourceLocationId,
      bookingUrl: facility.bookingUrl,
      officialUrl: facility.officialUrl,
      targetId: String(facility.resourceLocationId ?? facility.facilityId ?? ""),
      availableSiteCount: Number(facility.availableSiteCount || 0),
    }));
    const warnings = [...notChecked, ...failures, ...successful.flatMap((result) => result.warnings)].slice(0, 25);
    response.setHeader("Cache-Control", "public, max-age=0, s-maxage=300, stale-while-revalidate=900");
    const status = successful.length ? 200 : 502;
    const logPayload = { level: status === 200 ? "info" : "error", message: status === 200 ? "Live availability scan completed" : "All live availability providers failed", route: "/api/live-availability", requestId, country, region, providersSucceeded: successful.map((result) => result.provider), providersFailed: failures, scanned: successful.reduce((sum, result) => sum + result.scanned, 0), matches: facilities.length, durationMs: Date.now() - requestStartedAt };
    (status === 200 ? console.log : console.error)(JSON.stringify(logPayload));
    return response.status(status).json({
      mode: "live-availability",
      dates: { startDate, endDate, nights: searchMode === "exact" ? rangeDays : minimumNights, rangeDays, searchMode, minimumNights, weekendsOnly },
      facilities,
      coverage: {
        providers: successful.map((result) => result.providerLabel),
        eligible: successful.reduce((sum, result) => sum + result.eligible, 0),
        batchEligible: successful.reduce((sum, result) => sum + (result.batchEligible ?? result.scanned), 0),
        scanned: successful.reduce((sum, result) => sum + result.scanned, 0),
        matches: facilities.length,
        offset,
        limit,
        hasMore: successful.some((result) => result.hasMore),
        nextOffset: successful.some((result) => result.hasMore) ? offset + limit : null,
        providerStats: successful.map((result) => ({
          provider: result.provider,
          label: result.providerLabel,
          eligible: result.eligible,
          batchEligible: result.batchEligible ?? result.scanned,
          scanned: result.scanned,
          hasMore: Boolean(result.hasMore),
        })),
      },
      observations,
      warnings,
      fetchedAt: new Date().toISOString(),
      notice: "Availability was checked directly against the named government reservation systems for the selected stay. Confirm details before checkout on the official booking page.",
    });
  } catch (error) {
    const timedOut = error?.name === "AbortError";
    console.error(JSON.stringify({ level: "error", message: "Live availability scan crashed", route: "/api/live-availability", requestId, country, region, error: error?.message || String(error), timedOut, durationMs: Date.now() - requestStartedAt }));
    return response.status(timedOut ? 504 : 502).json({ error: timedOut ? "The live scan timed out" : (error?.message || "The live scan failed") });
  } finally {
    clearTimeout(timeout);
  }
}
