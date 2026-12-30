import { adaptEdgeRequest, hasNodeResponse } from "./_providers/edge-response.js";
import { mergePlaces, officialPlaces } from "./_providers/place-lists.js";

export const config = { runtime: "edge", regions: ["yul1"] };

const STATE_CODES = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
]);

export default async function handler(request, response) {
  if (!hasNodeResponse(response)) return adaptEdgeRequest(handler, request);
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    return response.status(405).json({ error: "Method not allowed" });
  }

  const state = String(request.query?.state || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2);
  const source = ["all", "state", "private"].includes(String(request.query?.source)) ? String(request.query.source) : "all";
  const search = String(request.query?.q || "").trim().toLocaleLowerCase("en-US").slice(0, 80);
  const limit = Math.min(Math.max(Number.parseInt(request.query?.limit, 10) || 24, 1), 500);
  const offset = Math.max(Number.parseInt(request.query?.offset, 10) || 0, 0);

  const known = STATE_CODES.has(state);
  const { lists, publishers, warnings } = known && source !== "private" ? await officialPlaces(state, "state") : { lists: [], publishers: [], warnings: [] };
  const facilities = mergePlaces(lists)
    .map((record) => ({ ...record, state }))
    .filter((record) => !search || [record.name, record.parent, record.organization].join(" ").toLocaleLowerCase("en-US").includes(search))
    .sort((first, second) => first.name.localeCompare(second.name, "en-US"));

  response.setHeader("Cache-Control", `public, max-age=0, s-maxage=${warnings.length ? 900 : 43200}, stale-while-revalidate=${warnings.length ? 86400 : 604800}`);
  return response.status(200).json({
    mode: warnings.length ? "partial-open-data" : "open-data",
    source: publishers.map(({ publisher }) => publisher).join(" + "),
    publishers,
    facilities: facilities.slice(offset, offset + limit),
    pagination: { total: facilities.length, limit, offset },
    requiresState: !known,
    hasList: publishers.length > 0,
    warnings,
    notice: !known
      ? "Choose a state. OpenCamp has official state park lists for some states only."
      : publishers.length
        ? `State park places come from open data published by the ${publishers[0].publisher}, which may not be complete. Private campgrounds aren't included. Nothing here shows live availability, so verify details with the operator.`
        : "OpenCamp has no official list of state park or private campgrounds for this state. Use the operator's own site. Federal campgrounds are listed separately.",
  });
}
