function mergeUnique(records, key = "id") {
  const unique = new Map();
  records.forEach((record) => {
    const value = String(record?.[key] || "");
    if (value) unique.set(value, record);
  });
  return [...unique.values()];
}

function combinePages(pages) {
  const latest = pages.at(-1) || {};
  const providerStats = new Map();
  pages.forEach((page) => {
    (page.coverage?.providerStats || []).forEach((stat) => {
      const current = providerStats.get(stat.provider) || { ...stat, scanned: 0, batchEligible: 0 };
      current.eligible = Math.max(Number(current.eligible || 0), Number(stat.eligible || 0));
      current.scanned += Number(stat.scanned || 0);
      current.batchEligible += Number(stat.batchEligible || 0);
      current.hasMore = Boolean(stat.hasMore);
      providerStats.set(stat.provider, current);
    });
  });
  const facilities = mergeUnique(pages.flatMap((page) => page.facilities || []));
  const observations = mergeUnique(pages.flatMap((page) => page.observations || []));
  const stats = [...providerStats.values()];
  return {
    ...latest,
    facilities,
    observations,
    warnings: [...new Set(pages.flatMap((page) => page.warnings || []))],
    coverage: {
      ...(latest.coverage || {}),
      providers: [...new Set(pages.flatMap((page) => page.coverage?.providers || []))],
      eligible: stats.length ? stats.reduce((sum, stat) => sum + stat.eligible, 0) : Number(latest.coverage?.eligible || 0),
      batchEligible: stats.reduce((sum, stat) => sum + stat.batchEligible, 0),
      scanned: stats.length ? stats.reduce((sum, stat) => sum + stat.scanned, 0) : pages.reduce((sum, page) => sum + Number(page.coverage?.scanned || 0), 0),
      matches: facilities.length,
      providerStats: stats,
    },
  };
}

export async function fetchLiveAvailabilityPages(parameters, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const params = new URLSearchParams(parameters);
  if (!params.has("limit")) params.set("limit", "60");
  let offset = Math.max(Number(params.get("offset")) || 0, 0);
  const pages = [];
  const visitedOffsets = new Set();
  const maxPages = Math.min(Math.max(Number(options.maxPages) || 20, 1), 30);

  while (pages.length < maxPages && !visitedOffsets.has(offset)) {
    visitedOffsets.add(offset);
    params.set("offset", String(offset));
    let response;
    try {
      response = await fetchImpl(`/api/live-availability?${params.toString()}`, { signal: options.signal });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || payload.warnings?.[0] || "Government reservation scan unavailable");
      pages.push(payload);
    } catch (error) {
      if (error?.name === "AbortError" || pages.length === 0) throw error;
      pages.push({ warnings: [`The remaining campground batches could not finish: ${error?.message || "scan unavailable"}`] });
      break;
    }

    const combined = combinePages(pages);
    options.onPage?.(combined);
    const current = pages.at(-1);
    if (!current.coverage?.hasMore || current.coverage?.nextOffset === null || current.coverage?.nextOffset === undefined) break;
    const nextOffset = Number(current.coverage.nextOffset);
    if (!Number.isFinite(nextOffset) || nextOffset <= offset) break;
    offset = nextOffset;
  }

  const combined = combinePages(pages);
  if (pages.length >= maxPages && combined.coverage?.hasMore) {
    combined.warnings = [...new Set([...(combined.warnings || []), `The browser stopped after ${maxPages} campground batches. Narrow the state or watch a specific campground for a faster scan.`])];
  }
  return combined;
}

export const liveAvailabilityInternals = { combinePages };
