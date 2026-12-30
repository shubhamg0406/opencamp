import { canadaDirectoryFallback } from "../src/data/directoryCampgrounds.js";
import { fetchParksCanadaPlaces } from "./_providers/parks-canada-places.js";
import { addCommunityPlaces, COMMUNITY_REGIONS, communityPlaces, mergePlaces, missingExamples, officialPlaces, OVERTURE_RELEASE, PLACE_LISTS } from "./_providers/place-lists.js";
import { adaptEdgeRequest, hasNodeResponse } from "./_providers/edge-response.js";

export const config = { runtime: "edge", regions: ["yul1"] };

const PROVINCES = ["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"];

const CURATED_PROVINCIAL_COUNTS = Object.fromEntries(PROVINCES.map((province) => [
  province,
  canadaDirectoryFallback.filter((record) => record.source === "provincial" && record.province === province).length,
]));

async function fetchParksCanada() {
  return (await fetchParksCanadaPlaces()).map(({ sites, ...place }) => ({
    ...place,
    parent: "Parks Canada place",
    organization: "Parks Canada",
    source: "federal",
    officialRecord: true,
  }));
}

export default async function handler(request, response) {
  if (!hasNodeResponse(response)) return adaptEdgeRequest(handler, request);
  const requestStartedAt = Date.now();
  const requestId = request.headers?.["x-vercel-id"] || request.headers?.get?.("x-vercel-id") || "local";
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    return response.status(405).json({ error: "Method not allowed" });
  }

  const source = ["all", "federal", "provincial", "other"].includes(String(request.query?.source)) ? String(request.query.source) : "all";
  const province = String(request.query?.province || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2);
  const query = String(request.query?.q || "").trim().toLocaleLowerCase("en-CA").slice(0, 80);
  const limit = Math.min(Math.max(Number.parseInt(request.query?.limit, 10) || 24, 1), 1500);
  const offset = Math.max(Number.parseInt(request.query?.offset, 10) || 0, 0);
  console.log(JSON.stringify({ level: "info", message: "Canadian directory query started", route: "/api/canada-campgrounds", requestId, source, province, limit, offset }));

  // "other" is only the volunteer-mapped places, for screens that already hold the official ones.
  const wantsProvincial = source !== "federal" && PROVINCES.includes(province);
  const hasCommunity = COMMUNITY_REGIONS.includes(province);
  // Volunteers map national parks too, so the Parks Canada list is needed to leave those out.
  const wantsFederal = ["all", "federal"].includes(source) || hasCommunity;
  const [federal, provincial, community] = await Promise.all([
    wantsFederal ? fetchParksCanada().then((records) => ({ records, warnings: [] }), () => ({ records: [], warnings: ["The Parks Canada list didn't load."] })) : { records: [], warnings: [] },
    wantsProvincial ? officialPlaces(province, "provincial") : { lists: [], publishers: [], warnings: [] },
    hasCommunity ? communityPlaces(province) : [],
  ]);
  const warnings = [...federal.warnings, ...provincial.warnings];
  const official = mergePlaces([federal.records.filter((record) => !province || record.province === province), ...provincial.lists.map((list) => list.map((record) => ({ ...record, province })))]);
  const listed = addCommunityPlaces(official, community.map((record) => ({ ...record, province })));
  // A few parks picked by hand stay until a list has them, marked as such.
  const examples = wantsProvincial && !provincial.lists.some((list) => list.length)
    ? missingExamples(canadaDirectoryFallback.filter((record) => record.source === "provincial" && record.province === province), listed)
      .map((record) => ({ ...record, officialRecord: false, communityMaintained: false, curatedFallback: true }))
    : [];
  const wanted = {
    all: () => true,
    federal: (record) => ["federal", "canada-federal"].includes(record.source),
    // Volunteers' Parks Canada places stay in: they are only there when Parks Canada's own list has none.
    provincial: (record) => record.source !== "federal",
    other: (record) => record.communityMaintained,
  }[source];
  const records = [...listed, ...examples].filter(wanted);
  const filtered = records
    .filter((record) => !query || [record.name, record.parent, record.organization, record.province].join(" ").toLocaleLowerCase("en-CA").includes(query))
    .sort((first, second) => first.name.localeCompare(second.name, "en-CA"));

  response.setHeader("Cache-Control", warnings.length ? "public, max-age=0, s-maxage=900, stale-while-revalidate=86400" : "public, max-age=0, s-maxage=43200, stale-while-revalidate=604800");
  console.log(JSON.stringify({ level: "info", message: "Canadian directory query completed", route: "/api/canada-campgrounds", requestId, source, province, total: filtered.length, warnings, durationMs: Date.now() - requestStartedAt }));
  return response.status(200).json({
    mode: warnings.length ? "partial-open-data" : "open-data",
    source: ["Parks Canada", ...provincial.publishers.map(({ publisher }) => publisher), ...(community.length ? [`OpenStreetMap contributors and Overture Maps Foundation (${OVERTURE_RELEASE})`] : [])].join(" + "),
    publishers: provincial.publishers,
    facilities: filtered.slice(offset, offset + limit),
    pagination: { total: filtered.length, limit, offset },
    warnings,
    coverage: {
      communityProvinces: COMMUNITY_REGIONS,
      // Only Quebec lists private campgrounds, and most provinces publish nothing for their own parks.
      partial: source !== "federal",
      listedProvinces: PLACE_LISTS.map(({ region }) => region).filter((region) => PROVINCES.includes(region)),
      curatedProvincialCounts: CURATED_PROVINCIAL_COUNTS,
    },
    requiresProvinceForProvincial: !province && source !== "federal",
    notice: examples.length && !hasCommunity
      ? "This list is partial. OpenCamp has no list for this province or territory, so it shows only a few of its parks. Use the operator's own site for the rest. Nothing here shows live availability."
      : province === "QC"
        ? "Places come from Parks Canada and the Quebec tourism ministry's list of registered campgrounds, saved December 29, 2026. It includes private and municipal campgrounds. Nothing here shows live availability, so verify details with the operator."
        : hasCommunity
          ? "This list is partial. Rows marked OpenStreetMap were mapped by volunteers and can be out of date or missing. Official lists come first where they exist. Nothing here shows live availability, so verify details with the operator."
          : "Places come from the official lists of Parks Canada, BC Parks, Nova Scotia and Quebec, with places mapped by OpenStreetMap volunteers in most other provinces and territories. Nothing here shows live availability, so verify details with the operator.",
  });
}
