import { createHash, randomBytes } from "node:crypto";
import { sendOpeningEmail, senderConfigured } from "./_alerts/mail.js";
import { key, parseRecord, redis, storageConfigured } from "./_alerts/redis.js";
import { safeEqual, secretConfigured } from "./_alerts/security.js";
import { scanRecreationGov } from "./_providers/recreation-gov.js";
import { scanUseDirect, USE_DIRECT_PROVIDERS } from "./_providers/use-direct.js";

const TIME_BUDGET_MS = 40000;
const LOCK_SECONDS = 90;
const CONCURRENCY = 2;
const MAX_UPSTREAM_REQUESTS = 200;

function authorized(request) {
  const secret = process.env.CRON_SECRET;
  return Boolean(secret) && safeEqual(request.headers?.authorization, `Bearer ${secret}`);
}

/** Two watches on the same campground share one request per run, and a run can never exceed its request cap. */
function sharedFetch() {
  const cache = new Map();
  return async (url, options = {}) => {
    const id = `${options.method || "GET"} ${url} ${options.body || ""}`;
    if (!cache.has(id)) {
      if (cache.size >= MAX_UPSTREAM_REQUESTS) throw new Error("Request cap reached for this run");
      cache.set(id, fetch(url, options).then(async (result) => ({ status: result.status, headers: new Headers(result.headers), text: await result.text() })));
    }
    const { status, headers, text } = await cache.get(id);
    if (status === 429) cache.delete(id);
    return new Response(text, { status, headers });
  };
}

async function checkWatch(watch, fetchImpl) {
  const today = new Date().toISOString().slice(0, 10);
  const options = {
    startDate: watch.flexible && watch.dateFrom < today ? today : watch.dateFrom,
    endDate: watch.dateTo,
    searchMode: watch.flexible ? "flexible" : "exact",
    minimumNights: watch.nights,
    weekendsOnly: watch.weekendsOnly,
    siteType: watch.siteType,
    minimumSites: watch.minimumSites,
    maximumOpenings: 60,
    targetId: watch.targetId,
    knownFacility: { id: watch.targetId, name: watch.name },
    concurrency: 1,
    signal: AbortSignal.timeout(15000),
    fetchImpl,
  };
  const result = USE_DIRECT_PROVIDERS[watch.provider] ? await scanUseDirect(watch.provider, options) : await scanRecreationGov(options);
  const facility = result.observations[0];
  if (!facility) throw new Error(result.warnings[0] || "The reservation system returned nothing");
  return {
    empty: !facility.sitesReported,
    openings: facility.openings.filter((opening) => opening.availableSiteCount >= watch.minimumSites),
  };
}

const openingId = (opening) => `${opening.startDate}/${opening.endDate}`;

/**
 * Compares a check with the previous one. The first check only records what is open, so an
 * alert always means "was closed, is now open". An answer with no sites at all is usually an
 * outage, so it only counts as closed once it has happened twice in a row.
 */
export function compareWithPrevious(state, check) {
  const emptyRuns = check.empty ? Number(state?.emptyRuns || 0) + 1 : 0;
  if (check.empty && emptyRuns < 2) return { next: { ...state, emptyRuns }, fresh: [] };
  const open = check.openings.map(openingId);
  const known = state?.open;
  const fresh = known ? check.openings.filter((opening) => !known.includes(openingId(opening))) : [];
  return { next: { ...state, emptyRuns, open }, fresh };
}

async function processWatch(watch, state, fetchImpl) {
  const { next, fresh } = compareWithPrevious(state, await checkWatch(watch, fetchImpl));
  next.checkedAt = new Date().toISOString();
  let emailed = false;
  if (fresh.length) {
    // The person may have stopped alerts since this run began.
    const [stillActive, blocked] = await redis([["EXISTS", key("watch", watch.id)], ["EXISTS", key("block", watch.userId)]]);
    if (!Number(stillActive) || Number(blocked)) return { opened: true, emailed: false };
    const sentCount = Number(state?.sent || 0);
    const fingerprint = createHash("sha256").update([watch.id, sentCount, ...fresh.map(openingId)].join("|")).digest("hex").slice(0, 40);
    emailed = (await sendOpeningEmail(watch, fresh, `opening-${fingerprint}`)) === "sent";
    next.sent = sentCount + (emailed ? 1 : 0);
    // An unsent opening stays recorded as closed, so the next run tries again.
    if (!emailed) next.open = next.open.filter((id) => !fresh.some((opening) => openingId(opening) === id));
  }
  await redis([["SET", key("state", watch.id), JSON.stringify(next), "EXAT", Math.floor(Date.parse(watch.dateTo) / 1000) + 2 * 86400]]);
  return { opened: fresh.length > 0, emailed };
}

async function loadWatches() {
  const [ids] = await redis([["SMEMBERS", key("active")]]);
  if (!ids?.length) return [];
  const [watchValues, stateValues] = await redis([
    ["MGET", ...ids.map((id) => key("watch", id))],
    ["MGET", ...ids.map((id) => key("state", id))],
  ]);
  const today = new Date().toISOString().slice(0, 10);
  const items = ids.map((id, index) => ({ id, watch: parseRecord(watchValues[index]), state: parseRecord(stateValues[index]) }));
  const current = items.filter(({ watch }) => watch && (watch.flexible ? watch.dateTo > today : watch.dateFrom >= today));
  const ended = items.filter((item) => !current.includes(item)).map((item) => item.id);
  if (ended.length) await redis([["SREM", key("active"), ...ended], ["DEL", ...ended.flatMap((id) => [key("watch", id), key("state", id)])]]);
  // Whatever has waited longest goes first, so a run that ends early never starves the same watch.
  return current.sort((first, second) => String(first.state?.checkedAt || "").localeCompare(String(second.state?.checkedAt || "")));
}

async function runScan() {
  const startedAt = Date.now();
  const queue = await loadWatches();
  const total = queue.length;
  const fetchImpl = sharedFetch();
  const paused = new Set();
  const counts = { checked: 0, opened: 0, emailed: 0, failed: 0 };

  async function worker() {
    while (queue.length && Date.now() - startedAt < TIME_BUDGET_MS) {
      const { watch, state } = queue.shift();
      if (paused.has(watch.provider)) { counts.failed += 1; continue; }
      try {
        const outcome = await processWatch(watch, state, fetchImpl);
        counts.checked += 1;
        if (outcome.opened) counts.opened += 1;
        if (outcome.emailed) counts.emailed += 1;
      } catch (error) {
        counts.failed += 1;
        // Told to slow down or refused: leave that system alone until the next run.
        if (/returned (403|429)/.test(error?.message || "")) paused.add(watch.provider);
        console.error(JSON.stringify({ level: "error", message: "Watch check failed", route: "/api/scan-watches", provider: watch.provider, error: error?.message || String(error) }));
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  // Only a run that reached every watch counts towards the alert time shown to people.
  if (!queue.length) await redis([["LPUSH", key("runs"), new Date(startedAt).toISOString()], ["LTRIM", key("runs"), 0, 6]]);
  return { watches: total, ...counts, waiting: queue.length };
}

export default async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  // Vercel's cron sends GET; Upstash QStash sends POST.
  if (!["GET", "POST"].includes(request.method)) {
    response.setHeader("Allow", "GET, POST");
    return response.status(405).json({ error: "Method not allowed" });
  }
  if (!authorized(request)) return response.status(401).json({ error: "Unauthorized" });
  if (!storageConfigured() || !senderConfigured() || !secretConfigured()) return response.status(200).json({ mode: "not-configured", checked: 0 });

  const lock = randomBytes(8).toString("hex");
  try {
    const [acquired] = await redis([["SET", key("scan-lock"), lock, "NX", "EX", LOCK_SECONDS]]);
    if (!acquired) return response.status(200).json({ mode: "already-running", checked: 0 });
    try {
      return response.status(200).json({ mode: "scheduled-live-scan", ...(await runScan()) });
    } finally {
      const [holder] = await redis([["GET", key("scan-lock")]]);
      if (holder === lock) await redis([["DEL", key("scan-lock")]]);
    }
  } catch (error) {
    console.error(JSON.stringify({ level: "error", message: "Scheduled scan failed", route: "/api/scan-watches", error: error?.message || String(error) }));
    return response.status(502).json({ error: "Scheduled watch scan failed" });
  }
}
