// The official BC Parks camping catalogue joined to the province's official park coordinates.
const BC_PARKS_CATALOGUE_ENDPOINT = "https://cms.bcparks.ca/api/protected-areas/search";
const BC_PARKS_MAP_ENDPOINT = "https://maps.gov.bc.ca/arcgis/rest/services/whse/bcgw_pub_whse_parks/MapServer/0/query";
const BC_PARKS_POINT_PAGE_SIZE = 1000;

function safeExternalUrl(value, fallback) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : fallback;
  } catch {
    return fallback;
  }
}

function normalizeOrcs(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? String(parsed) : "";
}

function bcCampingLabel(types = []) {
  const labels = {
    "backcountry-camping": "Backcountry camping",
    "cabins-huts": "Cabins and huts",
    "frontcountry-camping": "Frontcountry camping",
    "group-camping": "Group camping",
    "marine-accessible-camping": "Marine-accessible camping",
    "walk-in-camping": "Walk-in camping",
    "winter-camping": "Winter camping",
  };
  const matches = types.map((type) => labels[type.code]).filter(Boolean);
  return matches.length ? matches.join(" · ") : "BC Parks campground";
}

function normalizeBcPark(catalogueRecord, pointFeature) {
  const attributes = pointFeature?.attributes || {};
  const geometry = pointFeature?.geometry || {};
  const latitude = Number(geometry.y);
  const longitude = Number(geometry.x);
  const orcs = normalizeOrcs(catalogueRecord?.orcs || attributes.ORCS_PRIMARY);
  const name = String(catalogueRecord?.protectedAreaName || attributes.PROTECTED_LANDS_NAME || "").trim();
  if (!orcs || !name || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  const officialUrl = safeExternalUrl(
    attributes.PARK_WEBSITE_URL || (catalogueRecord?.slug ? `https://bcparks.ca/${catalogueRecord.slug}/` : ""),
    "https://bcparks.ca/find-a-park/",
  );
  return {
    id: `bc-parks-${orcs}`,
    name,
    parent: bcCampingLabel(catalogueRecord.parkCampingTypes),
    region: catalogueRecord.parkLocations?.[0]?.searchArea || attributes.SEARCH_AREA || "British Columbia",
    state: "BC",
    latitude,
    longitude,
    organization: "BC Parks",
    source: "bc-parks",
    officialUrl,
    reservable: null,
    officialRecord: true,
    availabilityKnown: false,
  };
}

async function fetchBcParksCatalogue(signal) {
  const url = new URL(BC_PARKS_CATALOGUE_ENDPOINT);
  url.searchParams.set("_start", "0");
  url.searchParams.set("_limit", "2000");
  const upstream = await fetch(url, { headers: { accept: "application/json" }, signal });
  if (!upstream.ok) throw new Error(`BC Parks catalogue returned ${upstream.status}`);
  const data = await upstream.json();
  return (data.data || []).filter((record) => Array.isArray(record.parkCampingTypes) && record.parkCampingTypes.length > 0);
}

async function fetchBcParksPointPage(offset, signal) {
  const url = new URL(BC_PARKS_MAP_ENDPOINT);
  url.searchParams.set("where", "1=1");
  url.searchParams.set("outFields", "ORCS_PRIMARY,ORCS_SECONDARY,PROTECTED_LANDS_NAME,SEARCH_AREA,PARK_WEBSITE_URL");
  url.searchParams.set("returnGeometry", "true");
  url.searchParams.set("outSR", "4326");
  url.searchParams.set("resultOffset", String(offset));
  url.searchParams.set("resultRecordCount", String(BC_PARKS_POINT_PAGE_SIZE));
  url.searchParams.set("f", "json");
  const upstream = await fetch(url, { headers: { accept: "application/json" }, signal });
  if (!upstream.ok) throw new Error(`BC Parks map returned ${upstream.status}`);
  const data = await upstream.json();
  if (data.error) throw new Error(data.error.message || "BC Parks map query failed");
  return data.features || [];
}

export async function fetchBcParks(signal) {
  const [catalogue, firstPoints, secondPoints] = await Promise.all([
    fetchBcParksCatalogue(signal),
    fetchBcParksPointPage(0, signal),
    fetchBcParksPointPage(BC_PARKS_POINT_PAGE_SIZE, signal),
  ]);
  const pointsByOrcs = new Map();
  [...firstPoints, ...secondPoints].forEach((feature) => {
    const orcs = normalizeOrcs(feature.attributes?.ORCS_PRIMARY);
    if (orcs) pointsByOrcs.set(orcs, feature);
  });
  const records = catalogue
    .map((record) => normalizeBcPark(record, pointsByOrcs.get(normalizeOrcs(record.orcs))))
    .filter(Boolean);
  return { records, total: catalogue.length };
}
