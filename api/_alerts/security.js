import { createHmac, timingSafeEqual } from "node:crypto";

function digest(purpose, value) {
  return createHmac("sha256", process.env.ALERTS_SECRET).update(`${purpose}:${value}`).digest("base64url");
}

export function secretConfigured() {
  return String(process.env.ALERTS_SECRET || "").length >= 32;
}

export function safeEqual(first, second) {
  const a = Buffer.from(String(first || ""));
  const b = Buffer.from(String(second || ""));
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

/** A stable private id for an address, so the address itself never appears in a link or key. */
export function userIdFor(email) {
  return digest("user", email).slice(0, 32);
}

export function hashAddress(value) {
  return digest("ip", value).slice(0, 24);
}

/** Purposes are "confirm" (one watch), "manage" and "stop" (one address). */
export function signToken(purpose, id) {
  return `${id}.${digest(purpose, id)}`;
}

export function readToken(purpose, token) {
  const text = String(token || "").slice(0, 200);
  const split = text.lastIndexOf(".");
  if (split < 1) return "";
  const id = text.slice(0, split);
  return /^[\w-]{8,64}$/.test(id) && safeEqual(text.slice(split + 1), digest(purpose, id)) ? id : "";
}
