// Shared by the page and the server, so both apply the same rules about what can be emailed.
export const SITE_TYPES = ["Any site", "Tent", "RV", "Electric", "Group", "Cabin / Yurt"];

export const EMAIL_ALERT_PROVIDERS = new Set([
  "recreation-gov", "reserve-california", "florida-state-parks", "ohio-state-parks",
  "virginia-state-parks", "arizona-state-parks", "missouri-state-parks", "minnesota-state-parks",
]);

/** Works out which reservation-system record a card, map marker or saved watch refers to. */
export function alertTarget(record = {}) {
  const id = String(record.id || "");
  const targetId = String(record.targetId || record.facilityId || record.resourceLocationId || "");
  if (record.provider) return { provider: record.provider, targetId };
  const ridb = id.match(/(?:^|-)ridb-(\d+)$/);
  if (ridb) return { provider: "recreation-gov", targetId: ridb[1] };
  const official = String(record.bookingUrl || record.officialUrl || "").match(/^https:\/\/www\.recreation\.gov\/camping\/campgrounds\/(\d+)/);
  return official ? { provider: "recreation-gov", targetId: official[1] } : { provider: "", targetId: "" };
}

export function emailAlertSupport({ kind, provider, targetId, siteType } = {}) {
  if (kind === "area") return { supported: false, reason: "Email alerts cover one campground at a time. This area is checked while OpenCamp is open." };
  if (!provider) return { supported: false, reason: "OpenCamp has no reservation system to check for this place." };
  if (provider === "alabama-state-parks") return { supported: false, reason: "Alabama State Parks' reservation system isn't answering checks, so OpenCamp can't email you about it." };
  if (!EMAIL_ALERT_PROVIDERS.has(provider)) return { supported: false, reason: "This reservation system blocks automated checks, so OpenCamp can't email you about it." };
  if (!/^\d{1,12}$/.test(String(targetId || ""))) return { supported: false, reason: "This campground can't be matched to its reservation system." };
  if (provider !== "recreation-gov" && siteType && siteType !== "Any site") return { supported: false, reason: "This state's system can't be filtered by site type. Choose Any site to get emails." };
  return { supported: true, reason: "" };
}

/** Describes the real gap between background checks, measured from completed runs. */
export function describeAlertDelay(alerts = {}) {
  const minutes = Number(alerts.everyMinutes);
  if (!alerts.lastScanAt) return "No background check has run yet, so there is no measured alert time.";
  if (!Number.isFinite(minutes) || minutes <= 0) return "Background checks have just started, so there is no measured alert time yet.";
  const gap = minutes < 90 ? `${Math.round(minutes)} minute${Math.round(minutes) === 1 ? "" : "s"}` : minutes < 36 * 60 ? `${Math.round(minutes / 60)} hours` : `${Math.round(minutes / 1440)} days`;
  return `Background checks are running about every ${gap}. An email can arrive that long after a site opens, and shorter openings can be missed.`;
}
