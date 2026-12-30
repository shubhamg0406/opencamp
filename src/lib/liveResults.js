import { distanceMiles } from "./community.js";

export const LIVE_SORT_MODES = [
  ["soonest", "Soonest opening"],
  ["sites", "Most sites open"],
  ["nearest", "Nearest to me"],
  ["name", "Name (A–Z)"],
];

export const PARK_LEVELS = [
  ["all", "All park systems"],
  ["federal", "Federal parks only"],
  ["state", "State / provincial parks only"],
];

const FEDERAL_SOURCES = new Set(["federal", "canada-federal"]);

export function parkLevelOf(record = {}) {
  if (FEDERAL_SOURCES.has(record.source)) return "federal";
  if (["state", "provincial", "bc-parks"].includes(record.source)) return "state";
  return "other";
}

export function matchesParkLevel(record, level) {
  if (!level || level === "all") return true;
  return parkLevelOf(record) === level;
}

function latLngOf(record = {}) {
  const lat = Number(record.latitude ?? record.lat);
  const lng = Number(record.longitude ?? record.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

export function distanceFrom(userLocation, record) {
  const point = latLngOf(record);
  if (!userLocation || !point) return null;
  return distanceMiles(userLocation, point);
}

export function openingsForNights(facility = {}, minimumNights = 0) {
  const openings = Array.isArray(facility.openings) ? facility.openings : [];
  if (!minimumNights || minimumNights < 2) return openings;
  return openings.filter((opening) => Number(opening.nights || 0) >= minimumNights);
}

/**
 * A result only survives the nights filter when the provider actually returned a
 * window of that length. Facilities whose windows are unknown are kept, because a
 * missing window is not evidence of a short stay.
 */
export function matchesNights(facility = {}, minimumNights = 0) {
  if (!minimumNights || minimumNights < 2) return true;
  if (!Array.isArray(facility.openings) || facility.openings.length === 0) return true;
  return openingsForNights(facility, minimumNights).length > 0;
}

export function soonestOpeningDate(facility = {}) {
  const dates = (facility.openings || []).map((opening) => opening.startDate).filter(Boolean).sort();
  return dates[0] || "";
}

export function sortLiveFacilities(facilities = [], sortMode = "soonest", userLocation = null) {
  const sorted = [...facilities];
  if (sortMode === "sites") {
    sorted.sort((first, second) => Number(second.availableSiteCount || 0) - Number(first.availableSiteCount || 0)
      || String(first.name || "").localeCompare(String(second.name || "")));
    return sorted;
  }
  if (sortMode === "nearest") {
    if (!userLocation) return sorted;
    sorted.sort((first, second) => {
      const firstDistance = distanceFrom(userLocation, first);
      const secondDistance = distanceFrom(userLocation, second);
      return (firstDistance ?? Number.POSITIVE_INFINITY) - (secondDistance ?? Number.POSITIVE_INFINITY);
    });
    return sorted;
  }
  if (sortMode === "name") {
    sorted.sort((first, second) => String(first.name || "").localeCompare(String(second.name || "")));
    return sorted;
  }
  sorted.sort((first, second) => {
    const firstDate = soonestOpeningDate(first);
    const secondDate = soonestOpeningDate(second);
    if (firstDate && secondDate && firstDate !== secondDate) return firstDate < secondDate ? -1 : 1;
    if (firstDate && !secondDate) return -1;
    if (!firstDate && secondDate) return 1;
    return Number(second.availableSiteCount || 0) - Number(first.availableSiteCount || 0);
  });
  return sorted;
}

/**
 * Turns the site identifiers a provider returned into a readable list, grouped by
 * loop where the provider names one. Only identifiers the provider actually sent
 * are shown; nothing is invented when a system exposes opaque ids.
 */
export function describeOpeningSites(opening = {}, limit = 6) {
  const labels = Array.isArray(opening.availableSiteLabels) ? opening.availableSiteLabels : [];
  const total = Number(opening.availableSiteCount || 0);
  if (labels.length) {
    const loops = new Map();
    labels.forEach(({ site, loop }) => {
      const key = String(loop || "").trim();
      const bucket = loops.get(key) || [];
      bucket.push(String(site));
      loops.set(key, bucket);
    });
    const shown = [...loops.entries()].map(([loop, sites]) => {
      const list = sites.slice(0, limit).map((site) => (site.startsWith("#") ? site : `#${site}`)).join(", ");
      return loop ? `${loop}: ${list}` : list;
    }).join(" · ");
    const shownCount = [...loops.values()].reduce((sum, sites) => sum + Math.min(sites.length, limit), 0);
    const remaining = total - shownCount;
    return remaining > 0 ? `${shown} +${remaining} more` : shown;
  }
  const ids = Array.isArray(opening.availableSiteIds) ? opening.availableSiteIds : [];
  if (!ids.length) return "";
  const shown = ids.slice(0, limit).map((id) => `#${id}`).join(", ");
  const remaining = total - Math.min(ids.length, limit);
  return remaining > 0 ? `${shown} +${remaining} more` : shown;
}

/**
 * Campgrounds a provider checked for this exact stay and reported as full (or with
 * fewer free sites than the group needs). These are real scan results, never a
 * directory listing, so a watch can be set on them honestly.
 */
export function fullCampgrounds(payload = {}, options = {}) {
  const minimumSites = Math.max(Number(options.minimumSites) || 1, 1);
  const matchedIds = new Set((payload.facilities || []).map((facility) => String(facility.id)));
  const query = String(options.query || "").trim().toLocaleLowerCase();
  return (payload.observations || [])
    .filter((observation) => observation.name && !matchedIds.has(String(observation.id)))
    .filter((observation) => Number(observation.availableSiteCount || 0) < minimumSites)
    .filter((observation) => matchesParkLevel(observation, options.parkLevel))
    .filter((observation) => !query
      || [observation.name, observation.park, observation.state, observation.providerLabel]
        .join(" ").toLocaleLowerCase().includes(query))
    .sort((first, second) => Number(second.availableSiteCount || 0) - Number(first.availableSiteCount || 0)
      || String(first.name || "").localeCompare(String(second.name || "")));
}

export function fullCampgroundLabel(observation = {}, minimumSites = 1) {
  const count = Number(observation.availableSiteCount || 0);
  if (count <= 0) return "Checked · no site free for this stay";
  return `Checked · only ${count} ${count === 1 ? "site" : "sites"} free, fewer than the ${minimumSites} you asked for`;
}

/** Turns a booking-system failure into something a camper can act on. */
export function explainScanWarning(warning = "") {
  const text = String(warning);
  const refused = text.match(/^(?:.*: )?(.+?)(?: session bootstrap| availability)? returned (\d{3}|an unexpected response)/);
  if (refused) {
    const [, system, status] = refused;
    if (status === "429") return `${system} is limiting requests right now, so some campgrounds weren't checked. Try again in a few minutes.`;
    if (status === "401" || status === "403") return `${system} is blocking automated checks, so its campgrounds weren't checked.`;
    return `${system} didn't answer, so its campgrounds weren't checked.`;
  }
  return text || "Try the same search again shortly.";
}
