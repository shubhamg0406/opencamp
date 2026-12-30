import { feedEnabled } from "./_providers/campsage-feed.js";
import { ownerOnly, senderConfigured } from "./_alerts/mail.js";
import { key, redis, storageConfigured } from "./_alerts/redis.js";
import { secretConfigured } from "./_alerts/security.js";

/** The usual gap between complete background checks, or null until two have finished. */
export function typicalGapMinutes(runs = [], now = Date.now()) {
  const times = runs.map((run) => Date.parse(run)).filter(Number.isFinite);
  if (times.length < 2) return null;
  const gaps = times.slice(1).map((time, index) => (times[index] - time) / 60000).sort((first, second) => first - second);
  // If checks have stopped, the wait so far is the honest figure.
  return Math.round(Math.max(gaps[Math.floor(gaps.length / 2)], (now - times[0]) / 60000, 1));
}

async function alertStatus() {
  const enabled = storageConfigured() && senderConfigured() && secretConfigured() && Boolean(process.env.CRON_SECRET);
  if (!enabled) return { enabled: false };
  try {
    const [runs] = await redis([["LRANGE", key("runs"), 0, 6]]);
    return { enabled: true, ownerOnly: ownerOnly(), lastScanAt: runs?.[0] || "", everyMinutes: typicalGapMinutes(runs || []) };
  } catch {
    return { enabled: true, ownerOnly: ownerOnly(), lastScanAt: "", everyMinutes: null };
  }
}

export default async function handler(request, response) {
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    return response.status(405).json({ error: "Method not allowed" });
  }

  const alerts = await alertStatus();
  response.setHeader("Cache-Control", "public, max-age=0, s-maxage=60, stale-while-revalidate=300");
  return response.status(200).json({
    mode: "hobby",
    deployment: {
      platform: process.env.VERCEL ? "vercel" : "local",
      environment: process.env.VERCEL_ENV || "development",
    },
    integrations: {
      ridb: Boolean(process.env.RIDB_API_KEY),
      email: senderConfigured(),
      storage: storageConfigured(),
      canadianFeed: feedEnabled(),
    },
    alerts,
    dataSources: {
      unitedStatesFederal: process.env.RIDB_API_KEY ? "RIDB official metadata + Recreation.gov live availability" : "RIDB key required; no substitute records",
      unitedStatesState: "State parks from Washington's and Michigan's open data; no list for other states",
      canadaFederal: `Parks Canada official directory + links to its booking search${feedEnabled() ? " + openings seen earlier by CampSage" : ""}`,
      canadaProvincial: `BC Parks, Nova Scotia and Quebec open data, OpenStreetMap places through Overture Maps elsewhere + links to official booking searches${feedEnabled() ? " + openings seen earlier by CampSage" : ""}`,
      weather: "Open-Meteo",
    },
    costs: {
      requiredPaidServices: 0,
      note: "Designed to run within free hobby tiers.",
    },
  });
}
