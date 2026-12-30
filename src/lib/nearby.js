import { AREAS } from "./areas.js";

export const CANADIAN_PROVINCES = new Set(["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"]);

/** U.S. states whose parks OpenCamp can't check itself, so they get the same place search. */
export const NEAR_STATES = new Set(["WA", "WI", "MI", "MD"]);

// What the CampSage feed was seen to cover on December 29, 2026. Its documentation gives neither figure.
export const FEED_DAYS = 60;
export const FEED_WINDOWS_PER_CAMPGROUND = 6;
export const FEED_MAX_RESULTS = 50;

export const RADIUS_CHOICES = [30, 60, 120, 200];
export const DEFAULT_RADIUS = 60;

const CITIES = [
  ["vancouver-city", "Vancouver", "BC", 49.28, -123.12], ["victoria", "Victoria", "BC", 48.43, -123.37], ["kelowna", "Kelowna", "BC", 49.89, -119.5],
  ["kamloops", "Kamloops", "BC", 50.67, -120.33], ["prince-george", "Prince George", "BC", 53.92, -122.75],
  ["calgary", "Calgary", "AB", 51.05, -114.07], ["edmonton", "Edmonton", "AB", 53.55, -113.49], ["waterton", "Waterton Lakes", "AB", 49.05, -113.91],
  ["saskatoon", "Saskatoon", "SK", 52.13, -106.67], ["regina", "Regina", "SK", 50.45, -104.62], ["prince-albert", "Prince Albert National Park", "SK", 53.92, -106.08],
  ["winnipeg", "Winnipeg", "MB", 49.9, -97.14], ["riding-mountain", "Riding Mountain", "MB", 50.66, -99.97],
  ["toronto", "Toronto", "ON", 43.65, -79.38], ["ottawa", "Ottawa", "ON", 45.42, -75.7], ["tobermory", "Tobermory and Bruce Peninsula", "ON", 45.25, -81.66],
  ["sudbury", "Sudbury and Killarney", "ON", 46.3, -81.2], ["thunder-bay", "Thunder Bay", "ON", 48.38, -89.25],
  ["montreal", "Montréal", "QC", 45.5, -73.57], ["quebec-city", "Québec City", "QC", 46.81, -71.21], ["gaspe", "Gaspé and Forillon", "QC", 48.83, -64.48],
  ["moncton", "Moncton", "NB", 46.09, -64.77], ["fredericton", "Fredericton", "NB", 45.96, -66.64],
  ["halifax", "Halifax", "NS", 44.65, -63.58], ["kejimkujik", "Kejimkujik", "NS", 44.43, -65.21],
  ["cavendish", "Cavendish", "PE", 46.49, -63.41],
  ["st-johns", "St. John's", "NL", 47.56, -52.71], ["gros-morne", "Gros Morne", "NL", 49.6, -57.9], ["terra-nova", "Terra Nova", "NL", 48.55, -53.95],
  ["whitehorse", "Whitehorse", "YT", 60.72, -135.06], ["yellowknife", "Yellowknife", "NT", 62.45, -114.37], ["iqaluit", "Iqaluit", "NU", 63.75, -68.52],
  ["seattle", "Seattle", "WA", 47.61, -122.33], ["deception-pass", "Deception Pass", "WA", 48.4, -122.65], ["spokane", "Spokane", "WA", 47.66, -117.43], ["leavenworth", "Leavenworth", "WA", 47.6, -120.66],
  ["madison", "Madison", "WI", 43.07, -89.4], ["milwaukee", "Milwaukee", "WI", 43.04, -87.91], ["devils-lake", "Devil's Lake", "WI", 43.42, -89.73], ["door-county", "Door County", "WI", 45.13, -87.24], ["bayfield", "Bayfield", "WI", 46.81, -90.82],
  ["detroit", "Detroit", "MI", 42.33, -83.05], ["grand-rapids", "Grand Rapids", "MI", 42.96, -85.67], ["traverse-city", "Traverse City", "MI", 44.76, -85.62], ["mackinaw-city", "Mackinaw City", "MI", 45.78, -84.73], ["marquette", "Marquette", "MI", 46.54, -87.4],
  ["baltimore", "Baltimore", "MD", 39.29, -76.61], ["frederick", "Frederick", "MD", 39.41, -77.41], ["deep-creek-lake", "Deep Creek Lake", "MD", 39.51, -79.32], ["ocean-city", "Ocean City and Assateague", "MD", 38.33, -75.09],
].map(([slug, name, province, lat, lng]) => ({ slug, name, provinces: [province], lat, lng }));

/** Places a search can start from. Park areas come first because they are what most people mean. */
export const NEAR_PLACES = [
  ...AREAS.filter(({ regions }) => regions[0][0] === "CA" || regions.some(([, region]) => NEAR_STATES.has(region))).map((area) => ({
    slug: area.slug,
    name: area.name,
    lat: area.lat,
    lng: area.lng,
    // Vancouver's area reaches into Washington, but nobody starts a Washington search there.
    provinces: area.regions.filter(([country, region]) => country === "CA" || (area.regions[0][0] === "US" && NEAR_STATES.has(region))).map(([, region]) => region),
  })),
  ...CITIES,
];

export function placesIn(province) {
  return NEAR_PLACES.filter((place) => place.provinces.includes(province));
}

export function nearPlace(slug) {
  return NEAR_PLACES.find((place) => place.slug === slug) || null;
}

/** Canada with its border states, and Maryland. Elsewhere there are direct sources, or none that fit. */
export function inSearchArea(lat, lng) {
  return (lat >= 41 && lat <= 84 && lng >= -142 && lng <= -52) || (lat >= 37.8 && lat < 41 && lng >= -79.6 && lng <= -75);
}

/** Tenths of a degree, about 11 km, so neither the feed nor our own server learns where someone is. */
export function roundCoordinate(value) {
  return Math.round(Number(value) * 10) / 10;
}

function daysAfter(date, days) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function nightsBetween(start, end) {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000);
}

/**
 * Keeps only the listed windows that fit the stay. An exact stay must be covered from arrival to
 * departure by one window. A flexible search returns the part of each window inside the range.
 */
export function matchingWindows(windows, { startDate, endDate, searchMode = "exact", minimumNights = 1, weekendsOnly = false }) {
  const usable = windows.map(({ start, nights }) => ({ start, end: daysAfter(start, nights) }));
  if (searchMode !== "flexible") {
    return usable.some(({ start, end }) => start <= startDate && end >= endDate)
      ? [{ startDate, endDate, nights: nightsBetween(startDate, endDate) }]
      : [];
  }
  const found = new Map();
  usable.forEach(({ start, end }) => {
    let from = start > startDate ? start : startDate;
    const to = end < endDate ? end : endDate;
    if (weekendsOnly) {
      for (; daysAfter(from, minimumNights) <= to; from = daysAfter(from, 1)) {
        if (new Date(`${from}T00:00:00Z`).getUTCDay() !== 5) continue;
        found.set(from, { startDate: from, endDate: daysAfter(from, minimumNights), nights: minimumNights });
      }
      return;
    }
    if (from < to && nightsBetween(from, to) >= minimumNights) found.set(`${from}|${to}`, { startDate: from, endDate: to, nights: nightsBetween(from, to) });
  });
  return [...found.values()].sort((first, second) => first.startDate.localeCompare(second.startDate) || second.nights - first.nights);
}

export function beyondFeed(endDate, now = new Date()) {
  return Boolean(endDate) && endDate > daysAfter(now.toISOString().slice(0, 10), FEED_DAYS + 1);
}

export function checkedAge(value, now = Date.now()) {
  const minutes = Math.round((now - Date.parse(value)) / 60000);
  if (!Number.isFinite(minutes)) return "check time not given";
  if (minutes < 2) return "checked just now";
  if (minutes < 60) return `checked ${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `checked ${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  return `checked ${Math.round(hours / 24)} days ago`;
}

/** Names the chosen filters the feed has no data for, so none is ignored in silence. */
export function filtersNotApplied({ siteType = "Any site", minimumSites = 1, activeFilter = "All open", sortMode = "" } = {}) {
  return [
    siteType !== "Any site" && "site type",
    (minimumSites > 1 || activeFilter === "Group-ready") && "group size",
    activeFilter === "Just opened" && "just opened",
    sortMode === "sites" && "most sites open",
  ].filter(Boolean);
}
