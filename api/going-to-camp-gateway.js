import { directGoingToCampEnabled, GOING_TO_CAMP_PROVIDERS, goingToCampProviderHeaders } from "./_providers/going-to-camp.js";

export const config = { runtime: "edge", regions: ["yul1"] };

const PATHS = {
  "resource-locations": "/api/resourceLocation",
  "availability-map": "/api/availability/map",
  equipment: "/api/equipment",
};

const MAP_PARAMETERS = new Set([
  "mapId",
  "resourceLocationId",
  "bookingCategoryId",
  "startDate",
  "endDate",
  "isReserving",
  "getDailyAvailability",
  "partySize",
  "numEquipment",
  "equipmentCategoryId",
  "filterData",
  "subEquipmentCategoryId",
]);

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export default async function handler(request) {
  if (!directGoingToCampEnabled()) return json({ error: "This gateway is switched off" }, 404);
  const secret = process.env.SCANNER_PROXY_SECRET;
  const suppliedSecret = request.headers.get("x-opencamp-gateway-secret") || "";
  if (!secret || suppliedSecret !== secret) {
    console.error(JSON.stringify({ level: "error", message: "Government gateway authorization mismatch", route: "/api/going-to-camp-gateway", hasConfiguredSecret: Boolean(secret), configuredLength: secret?.length || 0, hasSuppliedSecret: Boolean(suppliedSecret), suppliedLength: suppliedSecret.length }));
    return json({ error: "Unauthorized" }, 401);
  }
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);

  const requestUrl = new URL(request.url);
  const provider = GOING_TO_CAMP_PROVIDERS[requestUrl.searchParams.get("provider") || ""];
  const pathname = PATHS[requestUrl.searchParams.get("path") || ""];
  if (!provider || !pathname) return json({ error: "Unsupported government provider request" }, 400);

  const upstreamUrl = new URL(`https://${provider.host}${pathname}`);
  if (pathname === PATHS["availability-map"]) {
    requestUrl.searchParams.forEach((value, key) => {
      if (MAP_PARAMETERS.has(key)) upstreamUrl.searchParams.append(key, value);
    });
    if (!upstreamUrl.searchParams.has("mapId") || !upstreamUrl.searchParams.has("resourceLocationId") || !upstreamUrl.searchParams.has("startDate") || !upstreamUrl.searchParams.has("endDate")) {
      return json({ error: "Missing availability parameters" }, 400);
    }
  }

  try {
    const upstream = await fetch(upstreamUrl.toString(), { headers: goingToCampProviderHeaders(provider) });
    const body = await upstream.arrayBuffer();
    return new Response(body, {
      status: upstream.status,
      headers: {
        "content-type": upstream.headers.get("content-type") || "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return json({ error: "Government provider gateway failed", detail: error?.message || String(error) }, 502);
  }
}
