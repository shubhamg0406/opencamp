const STORAGE_KEY = "opencamp-live-availability-history-v1";
const JUST_OPENED_MS = 24 * 60 * 60 * 1000;
const HISTORY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

function readHistory(storage) {
  try {
    const value = JSON.parse(storage?.getItem(STORAGE_KEY) || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function writeHistory(storage, history) {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(history));
  } catch {
    // Availability remains usable when browser storage is disabled or full.
  }
}

function observationKey(scope, observation) {
  return `${scope}|${observation.provider || "provider"}|${observation.targetId || observation.id}`;
}

export function reconcileAvailabilityHistory(payload, scope, options = {}) {
  const storage = options.storage ?? (typeof window === "undefined" ? null : window.localStorage);
  const checkedAt = options.checkedAt || payload.fetchedAt || new Date().toISOString();
  const now = new Date(checkedAt).getTime();
  const history = readHistory(storage);
  const openingById = new Map();

  Object.entries(history).forEach(([key, value]) => {
    const checked = new Date(value?.checkedAt || 0).getTime();
    if (!Number.isFinite(checked) || now - checked > HISTORY_RETENTION_MS) delete history[key];
  });

  (payload.observations || []).forEach((observation) => {
    const key = observationKey(scope, observation);
    const previous = history[key];
    const count = Math.max(Number(observation.availableSiteCount) || 0, 0);
    const newlyOpened = Boolean(previous && Number(previous.count || 0) === 0 && count > 0);
    const openedAt = newlyOpened
      ? checkedAt
      : count > 0 && previous?.openedAt
        ? previous.openedAt
        : null;
    history[key] = { count, checkedAt, openedAt };
    if (openedAt && now - new Date(openedAt).getTime() <= JUST_OPENED_MS) openingById.set(String(observation.id), openedAt);
  });

  writeHistory(storage, history);
  return {
    ...payload,
    facilities: (payload.facilities || []).map((facility) => {
      const openedAt = openingById.get(String(facility.id));
      return { ...facility, justOpened: Boolean(openedAt), openedAt: openedAt || null };
    }),
  };
}

export function clearAvailabilityHistory(storage = typeof window === "undefined" ? null : window.localStorage) {
  try {
    storage?.removeItem(STORAGE_KEY);
  } catch {
    // Nothing else is required when browser storage is unavailable.
  }
}

export const availabilityHistoryInternals = { STORAGE_KEY, JUST_OPENED_MS };
