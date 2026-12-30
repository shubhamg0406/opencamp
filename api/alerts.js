import { randomBytes } from "node:crypto";
import { senderConfigured, recipientAllowed, sendConfirmationEmail, sendManageEmail } from "./_alerts/mail.js";
import { key, parseRecord, redis, storageConfigured, takeAllowance } from "./_alerts/redis.js";
import { hashAddress, readToken, secretConfigured, userIdFor } from "./_alerts/security.js";
import { describeRecreationGovFacility } from "./_providers/recreation-gov.js";
import { describeUseDirectFacility, USE_DIRECT_PROVIDERS } from "./_providers/use-direct.js";
import { emailAlertSupport, SITE_TYPES } from "../src/lib/emailAlerts.js";

const EMAIL_PATTERN = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]{2,}$/;
const PENDING_SECONDS = 48 * 3600;
const YEAR_SECONDS = 365 * 24 * 3600;
export const WATCH_LIMITS = Object.freeze({ perUser: 5, total: 100, signupsPerEmailPerDay: 3, signupsPerIpPerHour: 6 });

const CHECK_INBOX = "Check your inbox. If the request can be sent, an email arrives within a few minutes.";

function today() {
  return new Date().toISOString().slice(0, 10);
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function clientAddress(request) {
  const headers = request.headers || {};
  return String(headers["x-real-ip"] || headers["x-vercel-forwarded-for"] || headers["x-forwarded-for"] || "unknown").split(",")[0].trim();
}

function readBody(request) {
  let body = request.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { body = null; }
  }
  return body && typeof body === "object" && !Array.isArray(body) ? body : {};
}

function readPreferences(body) {
  const watch = {
    provider: String(body.provider || ""),
    targetId: String(body.targetId || ""),
    dateFrom: String(body.dateFrom || ""),
    dateTo: String(body.dateTo || ""),
    flexible: body.flexible === true || body.weekendsOnly === true,
    weekendsOnly: body.weekendsOnly === true,
    minimumSites: Number(body.minimumSites ?? 1),
    siteType: String(body.siteType || "Any site"),
  };
  const support = emailAlertSupport(watch);
  if (!support.supported) return { error: support.reason };
  if (!validDate(watch.dateFrom) || !validDate(watch.dateTo)) return { error: "Choose arrival and departure dates for this alert." };
  if (watch.dateFrom < today()) return { error: "The arrival date has already passed." };
  const rangeDays = Math.round((Date.parse(watch.dateTo) - Date.parse(watch.dateFrom)) / 86400000);
  if (Date.parse(watch.dateFrom) - Date.now() > YEAR_SECONDS * 1000) return { error: "Alerts can start up to one year ahead." };
  watch.nights = watch.flexible ? Number(body.nights ?? 1) : rangeDays;
  if (!Number.isInteger(watch.nights) || watch.nights < 1 || watch.nights > 14) return { error: "The stay must be between 1 and 14 nights." };
  if (rangeDays < watch.nights || rangeDays > 60) return { error: "The date range must fit the stay and be 60 days or less." };
  if (!Number.isInteger(watch.minimumSites) || watch.minimumSites < 1 || watch.minimumSites > 20) return { error: "Minimum sites must be between 1 and 20." };
  if (!SITE_TYPES.includes(watch.siteType)) return { error: "Choose a listed site type." };
  return { watch };
}

/** The name and booking link in an email always come from the reservation system, never from the sign-up request. */
async function lookUpCampground(watch) {
  const signal = AbortSignal.timeout(12000);
  return USE_DIRECT_PROVIDERS[watch.provider]
    ? describeUseDirectFacility(watch.provider, watch.targetId, { signal })
    : describeRecreationGovFacility(watch.targetId, { signal });
}

async function withinSignupLimits(request, userId) {
  const hour = new Date().toISOString().slice(0, 13);
  return await takeAllowance(`ip:${hashAddress(clientAddress(request))}:${hour}`, WATCH_LIMITS.signupsPerIpPerHour, 7200)
    && await takeAllowance(`email:${userId}:${today()}`, WATCH_LIMITS.signupsPerEmailPerDay, 172800);
}

function readEmail(body) {
  const email = String(body.email || "").trim().toLowerCase();
  return email.length <= 254 && EMAIL_PATTERN.test(email) ? email : "";
}

async function subscribe(request, response, body) {
  // Hidden from people; only form-filling bots complete it.
  if (body.website) return response.status(202).json({ message: CHECK_INBOX });
  const email = readEmail(body);
  if (!email) return response.status(400).json({ error: "Enter a valid email address." });
  const { watch, error } = readPreferences(body);
  if (error) return response.status(400).json({ error });
  if (!recipientAllowed(email)) return response.status(403).json({ error: "This copy of OpenCamp can only email its owner. Your watch still works in this browser." });

  const userId = userIdFor(email);
  if (!(await withinSignupLimits(request, userId))) return response.status(429).json({ error: "Too many alert requests. Try again tomorrow." });
  const [active, blocked] = await redis([["SCARD", key("active")], ["EXISTS", key("block", userId)]]);
  if (Number(active) >= WATCH_LIMITS.total) return response.status(503).json({ error: "Email alerts are full right now. Your watch still works in this browser." });
  if (Number(blocked)) return response.status(202).json({ message: CHECK_INBOX });

  const campground = await lookUpCampground(watch);
  if (!campground) return response.status(400).json({ error: "That campground was not found in its reservation system." });
  const record = { ...watch, ...campground, id: randomBytes(16).toString("base64url"), email, userId, createdAt: new Date().toISOString() };
  await redis([["SET", key("pending", record.id), JSON.stringify(record), "EX", PENDING_SECONDS]]);
  const outcome = await sendConfirmationEmail(record);
  if (outcome !== "sent") {
    await redis([["DEL", key("pending", record.id)]]);
    return response.status(503).json({ error: outcome === "limited" ? "OpenCamp has reached today's email limit. Try again tomorrow." : "The confirmation email could not be sent. Try again shortly." });
  }
  return response.status(202).json({ message: CHECK_INBOX });
}

async function userWatches(userId) {
  const [ids] = await redis([["SMEMBERS", key("user", userId)]]);
  if (!ids?.length) return [];
  const [values] = await redis([["MGET", ...ids.map((id) => key("watch", id))]]);
  const missing = ids.filter((id, index) => !values[index]);
  if (missing.length) await redis([["SREM", key("user", userId), ...missing]]);
  return values.map(parseRecord).filter(Boolean);
}

async function confirm(response, token) {
  const id = readToken("confirm", token);
  if (!id) return response.status(400).json({ error: "This confirmation link is not valid." });
  const [pendingValue, watchValue] = await redis([["GET", key("pending", id)], ["GET", key("watch", id)]]);
  if (watchValue) return response.status(200).json({ confirmed: true, name: parseRecord(watchValue)?.name || "" });
  const watch = parseRecord(pendingValue);
  if (!watch) return response.status(410).json({ error: "This link has expired. Set the alert again to get a new one." });

  if ((await userWatches(watch.userId)).length >= WATCH_LIMITS.perUser) {
    return response.status(409).json({ error: `Each address can have ${WATCH_LIMITS.perUser} alerts. Remove one from your alerts link, then confirm again.` });
  }
  const expiresAt = Math.floor(Date.parse(watch.dateTo) / 1000) + 2 * 86400;
  const [, , , userCount, activeCount] = await redis([
    ["SET", key("watch", id), JSON.stringify({ ...watch, confirmedAt: new Date().toISOString() }), "EXAT", expiresAt],
    ["SADD", key("user", watch.userId), id],
    ["SADD", key("active"), id],
    ["SCARD", key("user", watch.userId)],
    ["SCARD", key("active")],
    ["EXPIRE", key("user", watch.userId), YEAR_SECONDS * 2],
  ]);
  if (Number(userCount) > WATCH_LIMITS.perUser || Number(activeCount) > WATCH_LIMITS.total) {
    await removeWatches(watch.userId, [id]);
    return response.status(409).json({ error: "Email alerts are full right now. Try this link again later." });
  }
  await redis([["DEL", key("pending", id)]]);
  return response.status(200).json({ confirmed: true, name: watch.name });
}

async function removeWatches(userId, ids) {
  if (!ids.length) return;
  await redis([
    ["DEL", ...ids.flatMap((id) => [key("watch", id), key("state", id)])],
    ["SREM", key("active"), ...ids],
    ["SREM", key("user", userId), ...ids],
  ]);
}

async function stopAll(userId, { block = false } = {}) {
  const [ids] = await redis([["SMEMBERS", key("user", userId)]]);
  await removeWatches(userId, ids || []);
  if (block) await redis([["SET", key("block", userId), "1", "EX", YEAR_SECONDS]]);
}

async function sendLink(request, response, body) {
  const email = readEmail(body);
  if (!email) return response.status(400).json({ error: "Enter a valid email address." });
  const userId = userIdFor(email);
  if (!(await withinSignupLimits(request, userId))) return response.status(429).json({ error: "Too many requests. Try again tomorrow." });
  // The reply is the same whether or not the address has alerts, so it can't be used to look people up.
  if (recipientAllowed(email) && (await userWatches(userId)).length) {
    await sendManageEmail(email, userId, randomBytes(12).toString("hex"));
  }
  return response.status(202).json({ message: "If that address has alerts, its private link is on the way." });
}

function publicWatch(watch, state) {
  const { id, name, provider, targetId, bookingUrl, dateFrom, dateTo, nights, minimumSites, flexible, weekendsOnly, siteType } = watch;
  return { id, name, provider, targetId, bookingUrl, dateFrom, dateTo, nights, minimumSites, flexible, weekendsOnly, siteType, checkedAt: state?.checkedAt || "", openCount: state?.open?.length || 0 };
}

async function manage(response, body) {
  const userId = readToken("manage", body.token);
  if (!userId) return response.status(400).json({ error: "This alerts link is not valid." });
  if (body.remove) {
    const [ids] = await redis([["SMEMBERS", key("user", userId)]]);
    if (ids?.includes(String(body.remove))) await removeWatches(userId, [String(body.remove)]);
  }
  if (body.unblock === true) await redis([["DEL", key("block", userId)]]);
  const watches = await userWatches(userId);
  const [states] = watches.length ? await redis([["MGET", ...watches.map((watch) => key("state", watch.id))]]) : [[]];
  return response.status(200).json({ watches: watches.map((watch, index) => publicWatch(watch, parseRecord(states[index]))) });
}

export default async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return response.status(405).json({ error: "Method not allowed" });
  }
  if (!storageConfigured() || !senderConfigured() || !secretConfigured()) {
    return response.status(503).json({ mode: "browser-only", error: "Email alerts are not set up on this copy of OpenCamp. Your watch still works in this browser." });
  }

  try {
    // Mail apps call this address directly for one-click unsubscribe (RFC 8058).
    if (request.query?.unsubscribe) {
      const userId = readToken("stop", request.query.unsubscribe);
      if (!userId) return response.status(400).json({ error: "This link is not valid." });
      await stopAll(userId);
      return response.status(200).json({ stopped: true });
    }

    const body = readBody(request);
    if (body.action === "subscribe") return await subscribe(request, response, body);
    if (body.action === "confirm") return await confirm(response, body.token);
    if (body.action === "send-link") return await sendLink(request, response, body);
    if (body.action === "manage") return await manage(response, body);
    if (body.action === "stop") {
      const userId = readToken("stop", body.token);
      if (!userId) return response.status(400).json({ error: "This link is not valid." });
      await stopAll(userId, { block: body.block === true });
      return response.status(200).json({ stopped: true });
    }
    return response.status(400).json({ error: "Unknown request." });
  } catch (error) {
    console.error(JSON.stringify({ level: "error", message: "Alert request failed", route: "/api/alerts", error: error?.message || String(error) }));
    return response.status(502).json({ error: "Email alerts are temporarily unavailable. Try again shortly." });
  }
}
