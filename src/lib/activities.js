// Each filter matches the activity names published for U.S. federal campgrounds.
export const ACTIVITIES = [
  ["hiking", "Hiking", /\b(hiking|backpacking)\b/i],
  ["fishing", "Fishing", /\bfishing\b/i],
  ["boating", "Boating and paddling", /\b(boat|boating|canoeing|kayaking|paddling|paddle|sailing|rafting)\b/i],
  ["swimming", "Swimming", /\b(swimming|snorkeling)\b/i],
  ["biking", "Biking", /\bbiking\b/i],
  ["wildlife", "Wildlife viewing", /\b(wildlife|birding|bird watching)\b/i],
  ["horseback", "Horseback riding", /\bhorse/i],
  ["winter", "Winter sports", /\b(winter|ski|skiing|snow\w*|sledding|ice skating)\b/i],
];

export function activityKeysFor(names = []) {
  return ACTIVITIES.filter(([, , pattern]) => names.some((name) => pattern.test(String(name || "")))).map(([value]) => value);
}

export function federalFacilityId(record = {}) {
  if (record.provider === "recreation-gov") return String(record.facilityId || record.targetId || "");
  return String(record.id || "").match(/(?:^|-)ridb-(\d+)$/)?.[1] || "";
}

/**
 * "yes" and "no" need published data. Everything else is "unknown", which the page keeps
 * and labels, because Canadian and state systems do not publish activities.
 */
export function activityMatch(record, activity, facilities) {
  if (!activity) return "yes";
  const known = facilities?.[federalFacilityId(record)];
  if (!known) return "unknown";
  return known.includes(activity) ? "yes" : "no";
}
