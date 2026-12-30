const PROVIDERS = Object.freeze({
  "parks-canada": "reservation.pc.gc.ca",
  "bc-parks": "camping.bcparks.ca",
  "nova-scotia-parks": "novascotia.goingtocamp.com",
  "manitoba-parks": "manitoba.goingtocamp.com",
  "new-brunswick-parks": "parcsnbparks.ca",
  "newfoundland-labrador-parks": "nlcamping.ca",
  "gatineau-park": "reservations.ncc-ccn.gc.ca",
  "long-point-region": "longpoint.goingtocamp.com",
  "st-clair-region": "stclair.goingtocamp.com",
  "maitland-valley": "maitlandvalley.goingtocamp.com",
  "saugeen-valley": "saugeen.goingtocamp.com",
  "algonquin-highlands": "ahtrails.ca",
  "washington-state-parks": "washington.goingtocamp.com",
  "tacoma-power-parks": "tacomapower.goingtocamp.com",
  "wisconsin-state-parks": "wisconsin.goingtocamp.com",
  "maryland-state-parks": "parkreservations.maryland.gov",
  "michigan-state-parks": "midnrreservations.com",
});

const PATHS = Object.freeze({
  "resource-locations": "/api/resourceLocation",
  "availability-map": "/api/availability/map",
  equipment: "/api/equipment",
});

const MAP_PARAMETERS = new Set([
  "mapId", "resourceLocationId", "bookingCategoryId", "startDate", "endDate",
  "isReserving", "getDailyAvailability", "partySize", "numEquipment",
  "equipmentCategoryId", "filterData",
  "subEquipmentCategoryId",
]);

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function providerHeaders(host) {
  return {
    accept: "application/json, text/plain, */*",
    "accept-language": "en-CA,en;q=0.9",
    origin: `https://${host}`,
    referer: `https://${host}/`,
    "sec-fetch-dest": "empty",
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "same-origin",
    "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36",
  };
}

async function gateway(request, env) {
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
  const suppliedSecret = request.headers.get("x-opencamp-gateway-secret") || "";
  if (!env.SCANNER_PROXY_SECRET || suppliedSecret !== env.SCANNER_PROXY_SECRET) return json({ error: "Unauthorized" }, 401);

  const requestUrl = new URL(request.url);
  const host = PROVIDERS[requestUrl.searchParams.get("provider") || ""];
  const pathname = PATHS[requestUrl.searchParams.get("path") || ""];
  if (!host || !pathname) return json({ error: "Unsupported government provider request" }, 400);

  const upstreamUrl = new URL(`https://${host}${pathname}`);
  if (pathname === PATHS["availability-map"]) {
    requestUrl.searchParams.forEach((value, key) => {
      if (MAP_PARAMETERS.has(key)) upstreamUrl.searchParams.append(key, value);
    });
    if (!["mapId", "resourceLocationId", "startDate", "endDate"].every((key) => upstreamUrl.searchParams.has(key))) {
      return json({ error: "Missing availability parameters" }, 400);
    }
  }

  try {
    const upstream = await fetch(upstreamUrl, { headers: providerHeaders(host), redirect: "follow" });
    const body = await upstream.arrayBuffer();
    return new Response(body, {
      status: upstream.status,
      headers: {
        "content-type": upstream.headers.get("content-type") || "application/json; charset=utf-8",
        "cache-control": pathname === PATHS["resource-locations"] ? "private, max-age=300" : "no-store",
      },
    });
  } catch {
    return json({ error: "Government provider gateway failed" }, 502);
  }
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname === "/api/going-to-camp-gateway") return gateway(request, env);

    const response = await env.ASSETS.fetch(request);
    const acceptsHtml = request.headers.get("accept")?.includes("text/html");

    if (response.status !== 404 || !acceptsHtml || !["GET", "HEAD"].includes(request.method)) {
      return response;
    }

    const indexUrl = new URL(request.url);
    indexUrl.pathname = "/index.html";
    indexUrl.search = "";
    return env.ASSETS.fetch(new Request(indexUrl, request));
  },
};
