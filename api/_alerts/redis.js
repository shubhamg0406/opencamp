const PREFIX = "opencamp:alerts:";

export function key(...parts) {
  return PREFIX + parts.join(":");
}

export function storageConfigured() {
  return Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
}

/** Runs several commands in one request and returns their results, throwing on any error. */
export async function redis(commands) {
  if (!commands.length) return [];
  const response = await fetch(`${process.env.UPSTASH_REDIS_REST_URL.replace(/\/$/, "")}/pipeline`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${process.env.UPSTASH_REDIS_REST_TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`Watch storage returned ${response.status}`);
  return (await response.json()).map((item) => {
    if (item.error) throw new Error("Watch storage rejected a command");
    return item.result;
  });
}

export function parseRecord(value) {
  try {
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

/** Counts one use against a limit. Returns false, and gives the use back, when the limit is spent. */
export async function takeAllowance(name, limit, ttlSeconds) {
  const counter = key("limit", name);
  const [count] = await redis([["INCR", counter], ["EXPIRE", counter, ttlSeconds, "NX"]]);
  if (Number(count) <= limit) return true;
  await redis([["DECR", counter]]);
  return false;
}

export async function returnAllowance(name) {
  await redis([["DECR", key("limit", name)]]);
}
