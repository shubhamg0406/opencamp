// Official state and provincial campground lists. Each is a government open-data service, read when a
// visitor asks for that region and cached, or a saved copy in api/_data when the service is too slow. To add a source, append an entry: earlier entries win when
// two lists hold the same place. An entry must cover its region only, and name its publisher.
import { fetchBcParks } from "./bc-parks-places.js";

const USER_AGENT = "OpenCamp/0.0.0 (+https://opencamp-web.vercel.app)";
const TIMEOUT_MS = 12000;

const slug = (value) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function secureUrl(value, fallback) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : fallback;
  } catch {
    return fallback;
  }
}

async function readJson(name, address, parameters) {
  const url = new URL(address);
  Object.entries(parameters).forEach(([key, value]) => url.searchParams.set(key, value));
  const upstream = await fetch(url, { headers: { accept: "application/json", "user-agent": USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!upstream.ok) throw new Error(`${name} returned ${upstream.status}`);
  const data = await upstream.json();
  if (data.error) throw new Error(`${name} couldn't answer`);
  return data;
}

async function fetchNovaScotia() {
  const rows = await readJson("Nova Scotia open data", "https://data.novascotia.ca/resource/c6mf-qy4u.json", { park_type: "Camping", $limit: "500" });
  return rows.map((row) => ({
    id: `ns-parks-${slug(row.name_full || "")}`,
    name: String(row.name_full || "").trim(),
    parent: "Provincial camping park",
    organization: "Nova Scotia Parks",
    officialUrl: "https://parks.novascotia.ca/",
    latitude: row.the_geom?.coordinates?.[1],
    longitude: row.the_geom?.coordinates?.[0],
  }));
}

/** The layer has a row per campsite, so the server groups them by park. */
async function fetchWashington() {
  const data = await readJson("Washington State Parks open data", "https://services5.arcgis.com/4LKAHwqnBooVDUlX/arcgis/rest/services/Campsites/FeatureServer/78/query", {
    // Blank means active too, says the layer's own description.
    where: "Filter IS NULL OR Filter <> 'inactive'",
    groupByFieldsForStatistics: "ParkName",
    outStatistics: JSON.stringify([
      { statisticType: "count", onStatisticField: "OBJECTID", outStatisticFieldName: "sites" },
      { statisticType: "centroidaggregate", onStatisticField: "OBJECTID", outStatisticFieldName: "center" },
    ]),
    outSR: "4326",
    f: "json",
  });
  return (data.features || [])
    // One campsite means a misspelt duplicate, such as "Ranbow Falls". Beebe Bridge is a utility's park, not the state's.
    .filter(({ attributes }) => attributes?.ParkName && attributes.sites > 1 && attributes.ParkName !== "Beebe Bridge")
    .map(({ attributes, aggregateGeometries }) => ({
      id: `wa-parks-${slug(attributes.ParkName)}`,
      name: `${attributes.ParkName.trim()} State Park`,
      parent: "State park with campsites",
      organization: "Washington State Parks",
      officialUrl: "https://parks.wa.gov/find-parks",
      latitude: aggregateGeometries?.center?.y,
      longitude: aggregateGeometries?.center?.x,
    }));
}

/** Michigan lists parks, campgrounds and lodgings together. Keeps campgrounds, and parks with no campground of their own. */
async function fetchMichigan() {
  const data = await readJson("Michigan DNR open data", "https://services3.arcgis.com/Jdnp1TjADvSDxMAX/arcgis/rest/services/DNRRecreationSearchPointsOPENDATA/FeatureServer/0/query", {
    where: "LocationTypeTags LIKE '%campground%' OR OvernightTags IS NOT NULL",
    outFields: "ID,Title,LocationTypeTags,OvernightTags,PrimaryCTA,Latitude,Longitude",
    returnGeometry: "false",
    f: "json",
  });
  const rows = (data.features || []).map(({ attributes }) => attributes)
    .filter(({ Title, OvernightTags }) => Title && /campground|campsite|rustic sites|group-use|full-hookup/i.test(OvernightTags || ""));
  const pageOf = ({ PrimaryCTA }) => String(PrimaryCTA || "").split("#")[0];
  const isCampground = ({ LocationTypeTags }) => /campground/i.test(LocationTypeTags || "");
  const covered = new Set(rows.filter(isCampground).map(pageOf));
  return rows.filter((row) => isCampground(row) || (/state park/i.test(row.LocationTypeTags || "") && !covered.has(pageOf(row)))).map((row) => {
    const forest = /state forest/i.test(row.LocationTypeTags);
    return {
      id: `mi-dnr-${row.ID}`,
      name: row.Title.trim(),
      parent: forest ? "State forest campground" : "State park campground",
      organization: forest ? "Michigan DNR" : "Michigan State Parks",
      officialUrl: secureUrl(row.PrimaryCTA, "https://www.michigan.gov/recsearch"),
      latitude: row.Latitude,
      longitude: row.Longitude,
    };
  });
}

/** A saved copy, because the live feed is 11 MB and takes 18 seconds. It lists private and municipal campgrounds too. */
async function readQuebec() {
  const { QUEBEC_CAMPGROUNDS } = await import("../_data/quebec-campgrounds.js");
  return QUEBEC_CAMPGROUNDS.map(([id, name, town, latitude, longitude, website, sepaq]) => ({
    id,
    name,
    parent: `Registered campground · ${town}`,
    organization: sepaq ? "Sépaq" : "Quebec list",
    officialUrl: website || (sepaq ? "https://www.sepaq.com/en/reservation/camping" : ""),
    latitude,
    longitude,
    ...(sepaq ? {} : { source: "other" }),
  }));
}

export const PLACE_LISTS = [
  { region: "BC", publisher: "BC Parks", url: "https://bcparks.ca/", fetch: async () => (await fetchBcParks()).records },
  { region: "NS", publisher: "Province of Nova Scotia", url: "https://data.novascotia.ca/d/c6mf-qy4u", fetch: fetchNovaScotia },
  { region: "QC", publisher: "Ministère du Tourisme du Québec", url: "https://www.donneesquebec.ca/recherche/dataset/sit-quebec-campings", fetch: readQuebec },
  { region: "WA", publisher: "Washington State Parks and Recreation Commission", url: "https://geo.wa.gov/", fetch: fetchWashington },
  { region: "MI", publisher: "Michigan Department of Natural Resources", url: "https://gis-michigan.opendata.arcgis.com/", fetch: fetchMichigan },
];

// Campgrounds mapped by OpenStreetMap volunteers, taken from Overture Maps by scripts/build-overture-lists.mjs.
// They fill in for governments that publish no list, and never replace an official entry.
export const OVERTURE_RELEASE = "2026-12-16.0";
const COMMUNITY_LISTS = {
  AB: () => import("../_data/overture/AB.js"),
  BC: () => import("../_data/overture/BC.js"),
  MB: () => import("../_data/overture/MB.js"),
  NB: () => import("../_data/overture/NB.js"),
  NL: () => import("../_data/overture/NL.js"),
  NS: () => import("../_data/overture/NS.js"),
  NT: () => import("../_data/overture/NT.js"),
  ON: () => import("../_data/overture/ON.js"),
  PE: () => import("../_data/overture/PE.js"),
  SK: () => import("../_data/overture/SK.js"),
  YT: () => import("../_data/overture/YT.js"),
};

export const COMMUNITY_REGIONS = Object.keys(COMMUNITY_LISTS);

export async function communityPlaces(region) {
  if (!COMMUNITY_LISTS[region]) return [];
  return (await COMMUNITY_LISTS[region]()).default.map(([id, name, latitude, longitude, operator, website, kind]) => ({
    id,
    name,
    parent: kind ? `${operator} · from OpenStreetMap` : "Mapped by OpenStreetMap volunteers",
    organization: operator || "OpenStreetMap",
    officialUrl: website,
    latitude,
    longitude,
    source: ["other", "provincial", "canada-federal"][kind],
    officialRecord: false,
    communityMaintained: true,
  }));
}

/** The words that tell one place from another, without "Provincial Park", "Campground" and the like. */
export const plainName = (value) => slug(String(value || "")).replace(/-/g, " ")
  .replace(/\b(provincial|territorial|state|national|park|parc|campground|campgrounds|camping|campsite|terrain|recreation area|the|of|de|du|la|le)\b/g, " ")
  .replace(/\s+/g, " ").trim();

const located = ({ latitude, longitude }) => Number.isFinite(latitude) && Number.isFinite(longitude);

function milesBetween(first, second) {
  const x = (second.longitude - first.longitude) * Math.cos(((first.latitude + second.latitude) / 2) * Math.PI / 180);
  return Math.hypot(x, second.latitude - first.latitude) * 69;
}

/** Joins lists, dropping a place that an earlier list already has under the same name nearby. */
export function mergePlaces(lists) {
  const kept = [];
  for (const list of lists) {
    const earlier = [...kept];
    kept.push(...list.filter((record) => !earlier.some((other) => {
      const name = plainName(record.name) || record.name;
      return name === (plainName(other.name) || other.name) && (!located(record) || !located(other) || milesBetween(record, other) < 5);
    })));
  }
  return kept;
}

/** Adds volunteer-mapped places that no official list has: not the same name within 10 miles, nor anything within half a mile. */
export function addCommunityPlaces(official, community) {
  return [...official, ...community.filter((record) => !official.some((other) => {
    if (!located(other)) return plainName(record.name) === plainName(other.name);
    const apart = milesBetween(record, other);
    if (apart >= 10) return false;
    const [one, two] = [plainName(record.name), plainName(other.name)];
    return apart < 0.5 || one === two || (Math.min(one.length, two.length) > 4 && (one.startsWith(`${two} `) || two.startsWith(`${one} `)));
  }))];
}

/** The hand-picked parks that no list has, by name or park, so a new list never loses one. */
export function missingExamples(examples, records) {
  const listed = new Set(records.map(({ name }) => plainName(name)));
  return examples.filter(({ name, parent }) => !listed.has(plainName(name)) && !listed.has(plainName(parent)));
}

/** Every official list for one region. A list that fails is reported, never passed off as empty. */
export async function officialPlaces(region, source) {
  const lists = PLACE_LISTS.filter((list) => list.region === region);
  const settled = await Promise.allSettled(lists.map((list) => list.fetch()));
  return {
    lists: settled.filter(({ status }) => status === "fulfilled").map(({ value }) => value
      .filter((record) => record.name)
      .map((record) => ({ source, ...record, officialRecord: true, communityMaintained: false }))),
    publishers: lists.map(({ publisher, url }) => ({ publisher, url })),
    warnings: settled.flatMap(({ status }, index) => (status === "rejected" ? [`The ${lists[index].publisher} list didn't load.`] : [])),
  };
}
