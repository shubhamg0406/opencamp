import { CLIENT_NAME } from "./_providers/search-windows.js";

const US_FIRES = "https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Incident_Locations_Current/FeatureServer/0/query";
const BC_FIRES = "https://services6.arcgis.com/ubm4tcTYICKBpist/arcgis/rest/services/BCWS_ActiveFires_PublicView/FeatureServer/0/query";
const CANADA_FIRE_AREAS = "https://services.arcgis.com/wjcPoefzjpzCgffS/arcgis/rest/services/Active_Wildfire_Perimeters_in_Canada_View/FeatureServer/0/query";
const US_CHARGERS = "https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/Alternative_Fueling_Stations/FeatureServer/0/query";
const ALLOWED_HOSTS = new Set([US_FIRES, BC_FIRES, CANADA_FIRE_AREAS, US_CHARGERS].map((url) => new URL(url).hostname));

const HECTARES_PER_ACRE = 0.404686;
const RECENT_DAYS = 14;
const MAX_CHARGERS = 1000;

async function query(endpoint, parameters, signal) {
  const url = new URL(endpoint);
  if (!ALLOWED_HOSTS.has(url.hostname)) throw new Error("Map layer host is not allowed");
  Object.entries({ outSR: "4326", f: "json", ...parameters }).forEach(([name, value]) => url.searchParams.set(name, String(value)));
  const response = await fetch(url, { headers: { accept: "application/json", "user-agent": CLIENT_NAME }, signal });
  if (!response.ok) throw new Error(`Map layer returned ${response.status}`);
  const data = await response.json();
  if (data.error) throw new Error("Map layer query failed");
  return data;
}

function number(value) {
  return value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value);
}

function isoDate(value) {
  const time = number(value);
  return time ? new Date(time).toISOString().slice(0, 10) : "";
}

function httpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
}

const placed = (record) => record.latitude !== null && record.longitude !== null;

async function usFires(signal) {
  const data = await query(US_FIRES, {
    where: "IncidentTypeCategory='WF' AND FireOutDateTime IS NULL AND IncidentSize>=1",
    outFields: "OBJECTID,IncidentName,IncidentSize,PercentContained,POOState,FireDiscoveryDateTime,ModifiedOnDateTime_dt",
    orderByFields: "IncidentSize DESC",
    resultRecordCount: 1000,
  }, signal);
  return (data.features || []).map(({ attributes = {}, geometry = {} }) => ({
    id: `us-${attributes.OBJECTID}`,
    name: `${attributes.IncidentName || "Unnamed"} fire`,
    region: String(attributes.POOState || "").replace(/^US-/, ""),
    latitude: number(geometry.y),
    longitude: number(geometry.x),
    hectares: number(attributes.IncidentSize) === null ? null : Number(attributes.IncidentSize) * HECTARES_PER_ACRE,
    status: number(attributes.PercentContained) === null ? "" : `${Math.round(attributes.PercentContained)}% contained`,
    updated: isoDate(attributes.ModifiedOnDateTime_dt),
    url: "",
    source: "National Interagency Fire Center",
  })).filter(placed);
}

async function bcFires(signal) {
  const data = await query(BC_FIRES, {
    where: "FIRE_STATUS<>'Out'",
    outFields: "OBJECTID,INCIDENT_NAME,GEOGRAPHIC_DESCRIPTION,CURRENT_SIZE,FIRE_STATUS,FIRE_URL",
    orderByFields: "CURRENT_SIZE DESC",
    resultRecordCount: 1000,
  }, signal);
  return (data.features || []).map(({ attributes = {}, geometry = {} }) => ({
    id: `bc-${attributes.OBJECTID}`,
    name: `${String(attributes.GEOGRAPHIC_DESCRIPTION || attributes.INCIDENT_NAME || "Unnamed").trim()} fire`,
    region: "BC",
    latitude: number(geometry.y),
    longitude: number(geometry.x),
    hectares: number(attributes.CURRENT_SIZE),
    status: String(attributes.FIRE_STATUS || ""),
    updated: "",
    url: httpsUrl(attributes.FIRE_URL),
    source: "BC Wildfire Service",
  })).filter(placed);
}

/** This national layer keeps the whole season, so only areas with recent satellite hotspots are shown. */
async function canadaFires(signal) {
  const since = new Date(Date.now() - RECENT_DAYS * 86400000).toISOString().slice(0, 10);
  const data = await query(CANADA_FIRE_AREAS, {
    where: `LASTDATE >= DATE '${since}' AND Province <> 'British Columbia'`,
    outFields: "UID,AREA,Province,LASTDATE",
    returnGeometry: false,
    returnCentroid: true,
    orderByFields: "AREA DESC",
    resultRecordCount: 1000,
  }, signal);
  return (data.features || []).map(({ attributes = {}, centroid = {} }) => ({
    id: `ca-${attributes.UID}`,
    name: "Satellite-detected fire area",
    region: String(attributes.Province || ""),
    latitude: number(centroid.y),
    longitude: number(centroid.x),
    hectares: number(attributes.AREA),
    status: attributes.LASTDATE ? `Last hotspot ${isoDate(attributes.LASTDATE)}` : "",
    updated: isoDate(attributes.LASTDATE),
    url: "https://cwfis.cfs.nrcan.gc.ca/",
    source: "Natural Resources Canada CWFIS",
  })).filter(placed);
}

async function firesLayer(response, signal) {
  const sources = [["United States", usFires], ["British Columbia", bcFires], ["Rest of Canada", canadaFires]];
  const settled = await Promise.allSettled(sources.map(([, load]) => load(signal)));
  const missing = sources.filter((_, index) => settled[index].status === "rejected").map(([name]) => name);
  if (missing.length === sources.length) return response.status(502).json({ error: "Wildfire information is temporarily unavailable." });
  response.setHeader("Cache-Control", `public, max-age=0, s-maxage=${missing.length ? 120 : 1800}, stale-while-revalidate=${missing.length ? 300 : 3600}`);
  return response.status(200).json({
    layer: "fires",
    records: settled.flatMap((result) => result.status === "fulfilled" ? result.value : []),
    missing,
    fetchedAt: new Date().toISOString(),
  });
}

async function chargersLayer(request, response, signal) {
  const [west, south, east, north] = String(request.query?.bounds || "").split(",").map((value) => value === "" ? Number.NaN : Number(value));
  const valid = [west, south, east, north].every(Number.isFinite) && west >= -180 && east <= 180 && south >= -90 && north <= 90 && west < east && south < north;
  if (!valid || east - west > 12 || north - south > 8) return response.status(400).json({ error: "Zoom in to load charging stations." });
  const data = await query(US_CHARGERS, {
    where: "fuel_type_code='ELEC' AND access_code='public' AND status_code='E' AND country='US'",
    geometry: [west, south, east, north].join(","),
    geometryType: "esriGeometryEnvelope",
    inSR: "4326",
    outFields: "id,station_name,city,state,ev_dc_fast_num,ev_level2_evse_num,ev_network,access_days_time",
    // Fast chargers first, so a crowded area keeps the most useful ones.
    orderByFields: "ev_dc_fast_num DESC,id",
    resultRecordCount: MAX_CHARGERS,
  }, signal);
  const records = (data.features || []).map(({ attributes = {}, geometry = {} }) => ({
    id: `ev-${attributes.id}`,
    name: String(attributes.station_name || "Charging station"),
    region: [attributes.city, attributes.state].filter(Boolean).join(", "),
    latitude: number(geometry.y),
    longitude: number(geometry.x),
    fastPorts: number(attributes.ev_dc_fast_num) || 0,
    level2Ports: number(attributes.ev_level2_evse_num) || 0,
    hours: String(attributes.access_days_time || "").slice(0, 120),
  })).filter(placed);
  response.setHeader("Cache-Control", "public, max-age=0, s-maxage=86400, stale-while-revalidate=604800");
  return response.status(200).json({ layer: "ev", records, limited: Boolean(data.exceededTransferLimit), fetchedAt: new Date().toISOString() });
}

export default async function handler(request, response) {
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    return response.status(405).json({ error: "Method not allowed" });
  }
  const signal = AbortSignal.timeout(20000);
  try {
    if (request.query?.layer === "fires") return await firesLayer(response, signal);
    if (request.query?.layer === "ev") return await chargersLayer(request, response, signal);
    return response.status(400).json({ error: "Unknown map layer." });
  } catch {
    return response.status(502).json({ error: "This map layer is temporarily unavailable." });
  }
}
