import { returnAllowance, takeAllowance } from "./redis.js";
import { signToken } from "./security.js";

// Resend's free plan allows 100 emails a day and 3,000 a month. Confirmations get a
// smaller share, so a burst of sign-ups can never use up the alerts people rely on.
export const MAIL_LIMITS = Object.freeze({ perDay: 90, perMonth: 2800, confirmationsPerDay: 30, alertsPerUserPerDay: 6 });

export function siteOrigin() {
  const configured = process.env.PUBLIC_BASE_URL
    || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "");
  try {
    const url = new URL(configured);
    return url.protocol === "https:" || url.hostname === "localhost" ? url.origin : "";
  } catch {
    return "";
  }
}

export function senderConfigured() {
  return Boolean(process.env.RESEND_API_KEY && process.env.ALERT_FROM_EMAIL && siteOrigin());
}

/** Resend only delivers from resend.dev to the account owner, so other addresses must be refused. */
export function ownerOnly() {
  return /@resend\.dev>?\s*$/i.test(process.env.ALERT_FROM_EMAIL || "");
}

export function recipientAllowed(email) {
  return !ownerOnly() || email === String(process.env.ALERT_OWNER_EMAIL || "").trim().toLowerCase();
}

function dayKey() {
  return new Date().toISOString().slice(0, 10);
}

async function takeAll(allowances) {
  const taken = [];
  for (const [name, limit, ttl] of allowances) {
    if (!(await takeAllowance(name, limit, ttl))) {
      for (const previous of taken) await returnAllowance(previous);
      return null;
    }
    taken.push(name);
  }
  return taken;
}

async function deliver({ email, userId, subject, paragraphs, idempotencyKey, allowances }) {
  const day = dayKey();
  const taken = await takeAll([
    ...allowances,
    [`mail-day:${day}`, MAIL_LIMITS.perDay, 172800],
    [`mail-month:${day.slice(0, 7)}`, MAIL_LIMITS.perMonth, 2764800],
  ]);
  if (!taken) return "limited";

  const origin = siteOrigin();
  const stopToken = signToken("stop", userId);
  let response;
  try {
    response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "content-type": "application/json",
        "idempotency-key": idempotencyKey,
      },
      body: JSON.stringify({
        from: process.env.ALERT_FROM_EMAIL,
        to: [email],
        subject,
        text: [
          ...paragraphs,
          `Stop all OpenCamp emails: ${origin}/email-alerts#stop=${stopToken}`,
        ].join("\n\n"),
        headers: {
          "List-Unsubscribe": `<${origin}/api/alerts?unsubscribe=${stopToken}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
      }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    // The request may have been accepted, so the allowance stays spent. A retry reuses the same key.
    return "failed";
  }
  // 409 means this exact alert was already accepted on an earlier attempt.
  if (response.ok || response.status === 409) return "sent";
  for (const name of taken) await returnAllowance(name);
  return response.status === 429 ? "limited" : "failed";
}

export function describeStay(watch) {
  const nights = `${watch.nights} ${watch.nights === 1 ? "night" : "nights"}`;
  const dates = watch.flexible
    ? `any ${nights} between ${watch.dateFrom} and ${watch.dateTo}`
    : `${watch.dateFrom} to ${watch.dateTo}`;
  return `${dates}${watch.weekendsOnly ? ", Friday arrivals only" : ""}, ${watch.minimumSites}+ ${watch.minimumSites === 1 ? "site" : "sites"}, ${watch.siteType.toLowerCase()}`;
}

export function sendConfirmationEmail(watch) {
  return deliver({
    email: watch.email,
    userId: watch.userId,
    subject: `Confirm your OpenCamp alert: ${watch.name}`,
    paragraphs: [
      `Someone, hopefully you, asked OpenCamp to email this address when a site opens at ${watch.name}.`,
      `Stay: ${describeStay(watch)}.`,
      `Confirm within 48 hours: ${siteOrigin()}/email-alerts#confirm=${signToken("confirm", watch.id)}`,
      "If this wasn't you, ignore this email and no alerts will be sent.",
    ],
    idempotencyKey: `confirm-${watch.id}`,
    allowances: [[`confirm-day:${dayKey()}`, MAIL_LIMITS.confirmationsPerDay, 172800]],
  });
}

export function sendManageEmail(email, userId, requestId) {
  return deliver({
    email,
    userId,
    subject: "Your OpenCamp alerts link",
    paragraphs: [
      "Use this private link to see or remove your alerts. Anyone who has it can do the same, so don't forward it.",
      `${siteOrigin()}/email-alerts#manage=${signToken("manage", userId)}`,
    ],
    idempotencyKey: `manage-${requestId}`,
    allowances: [[`confirm-day:${dayKey()}`, MAIL_LIMITS.confirmationsPerDay, 172800]],
  });
}

export function sendOpeningEmail(watch, openings, idempotencyKey) {
  const shown = openings.slice(0, 8).map((opening) => `- ${opening.startDate} to ${opening.endDate}: ${opening.availableSiteCount} ${opening.availableSiteCount === 1 ? "site" : "sites"}`);
  if (openings.length > shown.length) shown.push(`- and ${openings.length - shown.length} more dates`);
  return deliver({
    email: watch.email,
    userId: watch.userId,
    subject: `Site open at ${watch.name}`,
    paragraphs: [
      `${watch.name} was full on OpenCamp's previous check and now shows:\n${shown.join("\n")}`,
      `Book on the official site: ${watch.bookingUrl}`,
      "OpenCamp checks on a schedule and can't hold a site, so this one may already be gone.",
      `Manage your alerts: ${siteOrigin()}/email-alerts#manage=${signToken("manage", watch.userId)}`,
    ],
    idempotencyKey,
    allowances: [[`alerts:${watch.userId}:${dayKey()}`, MAIL_LIMITS.alertsPerUserPerDay, 172800]],
  });
}
