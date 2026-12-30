const MONTHS = {
  Jan: 0,
  Feb: 1,
  Mar: 2,
  Apr: 3,
  May: 4,
  Jun: 5,
  Jul: 6,
  Aug: 7,
  Sep: 8,
  Oct: 9,
  Nov: 10,
  Dec: 11,
};

function dateInputToUtc(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return Number.isNaN(date.getTime()) ? null : date;
}

export function openingLabelToUtc(value, year = new Date().getFullYear()) {
  const match = /^([A-Z][a-z]{2})\s+(\d{1,2})$/.exec(value || "");
  if (!match || MONTHS[match[1]] === undefined) return null;
  return new Date(Date.UTC(year, MONTHS[match[1]], Number(match[2])));
}

export function windowMatchesPreferences(window, preferences = {}, year = new Date().getFullYear()) {
  const minimumNights = Number(preferences.minimumNights) || 1;
  const minimumSites = Number(preferences.minimumSites) || 1;
  if (window.nights < minimumNights || window.count < minimumSites) return false;
  if (preferences.adjacentOnly && Number(window.adjacentCount || 0) < minimumSites) return false;

  const requestedStart = dateInputToUtc(preferences.dateFrom);
  const requestedEnd = dateInputToUtc(preferences.dateTo);
  if (!requestedStart && !requestedEnd) return true;

  const openingStart = openingLabelToUtc(window.start, year);
  let openingEnd = openingLabelToUtc(window.end, year);
  if (!openingStart || !openingEnd) return false;
  if (openingEnd < openingStart) openingEnd = openingLabelToUtc(window.end, year + 1);

  if (preferences.exactDates) {
    if (requestedStart && requestedEnd) return openingStart <= requestedStart && openingEnd >= requestedEnd;
    if (requestedStart) return openingStart <= requestedStart && openingEnd > requestedStart;
    return openingStart < requestedEnd && openingEnd >= requestedEnd;
  }

  if (requestedStart && requestedEnd) return openingStart < requestedEnd && openingEnd > requestedStart;
  if (requestedStart) return openingEnd > requestedStart;
  return openingStart < requestedEnd;
}

function toLocalIsoDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function planningDateBounds(now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const end = new Date(start);
  end.setDate(end.getDate() + 120);
  return { min: toLocalIsoDate(start), max: toLocalIsoDate(end) };
}
