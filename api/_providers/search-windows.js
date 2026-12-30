// Sent to every system that accepts an ordinary, honest client.
export const CLIENT_NAME = "OpenCamp/0.1 (non-commercial campground availability checker)";

const DAY_MS = 24 * 60 * 60 * 1000;

function dateValue(value) {
  return new Date(`${value}T00:00:00Z`);
}

export function addDays(value, days) {
  const date = dateValue(value);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function daysBetween(startDate, endDate) {
  return Math.round((dateValue(endDate) - dateValue(startDate)) / DAY_MS);
}

export function datesForStay(startDate, endDate) {
  const dates = [];
  for (let date = startDate; date < endDate; date = addDays(date, 1)) dates.push(date);
  return dates;
}

export function candidateSearchWindows(options = {}) {
  const searchMode = options.searchMode === "flexible" ? "flexible" : "exact";
  if (searchMode === "exact") {
    return [{ startDate: options.startDate, endDate: options.endDate, nights: daysBetween(options.startDate, options.endDate), offset: 0 }];
  }

  const minimumNights = Math.min(Math.max(Number(options.minimumNights) || 1, 1), 14);
  const totalDays = daysBetween(options.startDate, options.endDate);
  const windows = [];
  for (let offset = 0; offset + minimumNights <= totalDays; offset += 1) {
    const startDate = addDays(options.startDate, offset);
    if (options.weekendsOnly && dateValue(startDate).getUTCDay() !== 5) continue;
    windows.push({ startDate, endDate: addDays(startDate, minimumNights), nights: minimumNights, offset });
  }
  return windows;
}

export function chooseBestOpening(openings = []) {
  return [...openings].sort((first, second) => second.availableSiteCount - first.availableSiteCount || first.startDate.localeCompare(second.startDate))[0] || null;
}

export const searchWindowInternals = { DAY_MS };
