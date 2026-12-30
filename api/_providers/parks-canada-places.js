const LAYER = "https://services2.arcgis.com/wCOMu5IS7YdSyPNx/arcgis/rest/services/vw_Accommodation_Hebergement_V2_FGP/FeatureServer/0/query";
const CAMPING_PAGE = "https://parks.canada.ca/voyage-travel/hebergement-accommodation/initiation-camping-learn/campement-campgrounds";

// The Alberta–British Columbia border follows the Continental Divide up to 120° W: [latitude, longitude].
const DIVIDE = [[48.9, -114.06], [49.6, -114.7], [50.3, -114.8], [50.7, -115.3], [51.1, -115.85], [51.23, -116.05], [51.45, -116.28], [51.75, -116.9], [52.2, -117.4], [52.9, -118.45], [53.4, -119.2], [53.8, -120]];

function divideLongitude(latitude) {
  const upper = DIVIDE.findIndex(([value]) => value >= latitude);
  if (upper === -1) return -120;
  if (upper === 0) return DIVIDE[0][1];
  const [lowLatitude, lowLongitude] = DIVIDE[upper - 1];
  const [highLatitude, highLongitude] = DIVIDE[upper];
  return lowLongitude + ((latitude - lowLatitude) / (highLatitude - lowLatitude)) * (highLongitude - lowLongitude);
}

/** Approximate province for a national park campground. Simplified borders, checked against every place in the layer. */
export function provinceForPoint(latitude, longitude) {
  if (latitude >= 60) return longitude < -128 ? "YT" : longitude < -102 ? "NT" : "NU";
  if (longitude < divideLongitude(latitude)) return "BC";
  if (longitude < -110) return "AB";
  if (longitude < -101.6) return "SK";
  if (longitude < -95.15) return "MB";
  if (longitude < -79.5 || (latitude < 45.6 && longitude < -74.35)) return "ON";
  if (latitude > 51.4 && longitude > -57.5) return "NL";
  if (longitude > -59.6) return "NL";
  if (latitude >= 48.05 || longitude < -69.05) return "QC";
  if (latitude > 45.95 && latitude < 47.1 && longitude > -64.45 && longitude < -61.9) return "PE";
  if (longitude > -64.1 || (latitude < 45.05 && longitude > -66.45)) return "NS";
  return "NB";
}

function officialUrl(value) {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) ? url.toString().replace(/^http:/, "https:") : CAMPING_PAGE;
  } catch {
    return CAMPING_PAGE;
  }
}

/**
 * Every Parks Canada campground, one record each. The layer has a row per campsite (over 8,000),
 * so the server groups them: reading rows directly stops at 2,000 and silently loses the rest.
 */
export async function fetchParksCanadaPlaces(signal) {
  const url = new URL(LAYER);
  url.searchParams.set("where", "Accommodation_Type='Camping'");
  url.searchParams.set("groupByFieldsForStatistics", "Name_e,URL_e");
  url.searchParams.set("outStatistics", JSON.stringify([
    { statisticType: "count", onStatisticField: "OBJECTID", outStatisticFieldName: "sites" },
    { statisticType: "centroidaggregate", onStatisticField: "OBJECTID", outStatisticFieldName: "center" },
  ]));
  url.searchParams.set("outSR", "4326");
  url.searchParams.set("resultRecordCount", "2000");
  url.searchParams.set("f", "json");
  const upstream = await fetch(url, { headers: { accept: "application/json" }, signal });
  if (!upstream.ok) throw new Error(`Parks Canada returned ${upstream.status}`);
  const data = await upstream.json();
  if (data.error) throw new Error(data.error.message || "Parks Canada query failed");

  const places = new Map();
  for (const { attributes = {}, aggregateGeometries } of data.features || []) {
    const name = String(attributes.Name_e || "").replace(/^Site \w+\s*-\s*/i, "").trim();
    // Rows without a campground name hold only a site number.
    if (!/\p{L}{3}/u.test(name)) continue;
    const point = aggregateGeometries?.center || {};
    const latitude = Number(point.y);
    const longitude = Number(point.x);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;
    const province = String(attributes.URL_e || "").match(/\/(ab|bc|mb|nb|nl|ns|nt|nu|on|pe|qc|sk|yt)\//i)?.[1]?.toUpperCase() || provinceForPoint(latitude, longitude);
    const sites = Number(attributes.sites) || 1;
    const key = `${name.toLocaleLowerCase("en-CA")}|${province}`;
    const existing = places.get(key);
    if (existing && existing.sites >= sites) continue;
    places.set(key, {
      id: `parks-canada-${name.normalize("NFD").toLowerCase().replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-${province}`,
      name,
      province,
      latitude: Number(latitude.toFixed(6)),
      longitude: Number(longitude.toFixed(6)),
      officialUrl: officialUrl(attributes.URL_e),
      sites,
    });
  }
  return [...places.values()];
}
