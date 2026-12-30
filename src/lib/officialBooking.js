import { BC_PARK_BOOKING, BC_PARK_OTHER_BOOKING } from "../data/bcParkBooking.js";

// Every link format and alert below was tried or read on the operator's own site on December 29, 2026.
// `rootMap` opens the operator's map of all parks. `people` is that site's party-size category.
const PARKS_CANADA = {
  name: "Parks Canada",
  host: "reservation.pc.gc.ca",
  rootMap: -2147483575,
  people: -32767,
  alert: { name: "Notify me", steps: "On the booking page, pick the campground, press Notify me, then Save notification. It covers frontcountry camping and Parks Canada accommodations.", source: "https://parks.canada.ca/voyage-travel/reserve/instructions" },
};

const PROVINCIAL = {
  AB: {
    name: "Alberta Parks",
    matches: /Alberta Parks|Provincial (Park|Recreation Area)/,
    page: "https://www.albertaparks.ca/shop/",
    alert: { name: "Spot Watch", steps: "Sign in to your Alberta Parks account, search for your campground and dates, then press Spot Watch. Alerts come by email or text.", source: "https://www.albertaparks.ca/shop/" },
  },
  BC: {
    name: "BC Parks",
    matches: /BC Parks/,
    host: "camping.bcparks.ca",
    page: "https://camping.bcparks.ca/",
    monthsAhead: 3,
    alert: { name: "Notify Me", steps: "On the booking page, pick the park, press Notify me, then Save Notification. You can keep five.", source: "https://engage.gov.bc.ca/bcparksblog/?p=34106" },
  },
  MB: {
    name: "Manitoba Parks",
    matches: /Manitoba Parks|Provincial Park/,
    host: "manitoba.goingtocamp.com",
    rootMap: -2147483648,
    people: -32768,
    alert: { name: "availability notifications", steps: "Sign in on the booking site and add up to five notifications in your account profile. They come by email.", source: "https://www.gov.mb.ca/sd/parks/prs/" },
  },
  NB: {
    name: "Parks New Brunswick",
    matches: /Parks New Brunswick|Parks NB|Parcs NB|Parcs N\.-B\.|Provincial Park|Parc provincial/,
    host: "reservations.parcsnbparks.ca",
    rootMap: -2147483648,
    people: -32768,
    alert: { name: "Notify me", steps: "On the booking page, pick the park on the map, then press Notify me.", source: "https://reservations.parcsnbparks.ca/" },
  },
  NL: {
    name: "Newfoundland and Labrador Parks",
    matches: /Newfoundland and Labrador Parks|Provincial Park/,
    host: "www.nlcamping.ca",
    rootMap: -2147483642,
    people: -32767,
    tab: 3,
  },
  NS: {
    name: "Nova Scotia Parks",
    matches: /Nova Scotia Parks|Provincial Park/,
    host: "novascotia.goingtocamp.com",
    rootMap: -2147483636,
    people: -32767,
    alert: { name: "Notify Me", steps: "On the booking page, pick the park, dates and equipment, then press Notify Me.", source: "https://parks.novascotia.ca/make-reservation" },
  },
  NT: {
    name: "NWT Parks",
    matches: /NWT Parks|Territorial Park/,
    host: "nwtparks.goingtocamp.com",
    rootMap: -2147483589,
    people: -32768,
  },
  NU: { name: "Nunavut Parks", matches: /Nunavut Parks|Territorial Park/, page: "https://nunavutparks.com/", information: true },
  ON: {
    name: "Ontario Parks",
    matches: /Ontario Parks|Provincial Park/,
    host: "reservations.ontarioparks.ca",
    rootMap: -2147483464,
    people: -32768,
    alert: { name: "availability notifications", steps: "Sign in on the booking site, search for your park and dates, then set the notification. It follows your search filters and comes by email.", source: "https://blog.ontarioparks.ca/new-reservation-features/" },
  },
  PE: { name: "PEI Provincial Parks", matches: /PEI Provincial Parks|PEI Parks|Provincial Park/, page: "https://www.tourismpei.com/what-to-do/beaches-parks", information: true },
  QC: { name: "Sépaq", matches: /s[ée]paq/i, page: "https://www.sepaq.com/en/reservation/camping" },
  SK: {
    name: "Saskatchewan Parks",
    matches: /Saskatchewan Parks|Provincial Park|Interprovincial Park/,
    page: "https://saskparks.tourismsaskatchewan.com/",
    alert: { name: "availability notifications", steps: "On the booking site's map view, choose Create Availability Notification. Alerts go to your account's email.", source: "https://saskparks.tourismsaskatchewan.com/media/media-library/pdfs/availability-notifications-guide.pdf" },
  },
  YT: { name: "Yukon Parks", matches: /Yukon Parks|Government of Yukon/, page: "https://yukon.ca/en/outdoor-recreation-and-wildlife/camping", information: true },
};

// U.S. state systems that OpenCamp can't check itself. Tried on their own sites on December 29, 2026.
const STATE_SYSTEMS = {
  WA: [
    {
      name: "Washington State Parks",
      matches: /State Park/,
      host: "washington.goingtocamp.com",
      rootMap: -2147483335,
      people: -32767,
      monthsAhead: 9,
      alert: { name: "Notify me", steps: "On the booking page, pick the park on the map, then press Notify me.", source: "https://washington.goingtocamp.com/" },
    },
    {
      name: "Tacoma Power Parks",
      matches: /Tacoma (Power|Public Utilities)|Taidnapam|Mossyrock Park|Mayfield Lake Park|Alder Lake Park/,
      host: "tacomapower.goingtocamp.com",
      rootMap: -2147483635,
      people: -32767,
      alert: { name: "Notify me", steps: "On the booking page, pick the park on the map, then press Notify me.", source: "https://tacomapower.goingtocamp.com/" },
    },
  ],
  WI: [{
    name: "Wisconsin State Parks",
    matches: /State (Park|Forest|Recreation Area)/,
    host: "wisconsin.goingtocamp.com",
    rootMap: -2147483605,
    people: -32768,
    monthsAhead: 11,
    alert: { name: "Notify Me", steps: "On the booking page, pick the park and dates, then press Notify Me. Alerts come by email.", source: "https://dnr.wisconsin.gov/topic/parks/camping/faq" },
  }],
  MI: [{
    name: "Michigan State Parks",
    // Most state forest campgrounds are first come, first served.
    matches: /State (Park|Recreation Area)/,
    host: "midnrreservations.com",
    rootMap: -2147483580,
    people: -32768,
    monthsAhead: 6,
    alert: { name: "Notify Me", steps: "On the booking page, search for the park and dates, then press Notify Me. Alerts come by email.", source: "https://content.govdelivery.com/accounts/MIDNR/bulletins/2ee484b" },
  }],
  // Maryland moved to Aspira in February 2026, so this links to the state's own page.
  MD: [{ name: "Maryland State Parks", matches: /State (Park|Forest)/, page: "https://dnr.maryland.gov/publiclands/Pages/campinginfo.aspx", pageKind: "camping page, which links to its booking site" }],
};

// Parks Canada doesn't publish booking numbers per campground. These two were seen on its own pages.
const PARKS_CANADA_PLACES = {
  "tunnel mountain village ii": [-2147483648, -2147483611],
  "rocky mountain house campground": [-2147483549, -2147483244],
};

export const MAX_PARTY = 10;

function addDays(date, days) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** One stay to put in an official search. A flexible window becomes its first dates that fit. */
export function stayToCheck({ dateFrom, dateTo, flexible = false, weekendsOnly = false, nights = 1 }, today = new Date().toISOString().slice(0, 10)) {
  if (!dateFrom || !dateTo || dateFrom >= dateTo || dateFrom < today) return null;
  if (!flexible && !weekendsOnly) return { startDate: dateFrom, endDate: dateTo };
  let startDate = dateFrom;
  if (weekendsOnly) while (new Date(`${startDate}T00:00:00Z`).getUTCDay() !== 5) startDate = addDays(startDate, 1);
  const endDate = addDays(startDate, Math.max(nights, 1));
  return endDate <= dateTo ? { startDate, endDate, firstFit: true } : null;
}

function hostOf(value) {
  try {
    return new URL(value).hostname;
  } catch {
    return "";
  }
}

function linkOf(record) {
  return record.officialUrl || record.bookingUrl || "";
}

/** The parks agency that books this campground, or null when that can't be told from the record. */
export function operatorOf(record) {
  const source = record.directorySource || record.source || "";
  const names = [record.organization, record.name, record.park, record.parent].filter(Boolean).join(" · ");
  if (source === "private") return null;
  if (source === "canada-federal" || record.organization === "Parks Canada" || /^Parks Canada\b/.test(record.park || "") || /(^|\.)(parks\.canada|pc\.gc)\.ca$/.test(hostOf(linkOf(record)))) return PARKS_CANADA;
  const region = record.state || record.province;
  if (STATE_SYSTEMS[region]) {
    if (source === "federal" || record.provider === "recreation-gov") return null;
    // Maryland's booking links are dropped, so its feed records have no host to go by.
    return STATE_SYSTEMS[region].find(({ host, matches }) => (host && host === hostOf(linkOf(record))) || matches.test(names))
      || (String(record.id).startsWith("campsage-") ? STATE_SYSTEMS[region].find(({ host }) => !host) || null : null);
  }
  const operator = PROVINCIAL[region];
  if (!operator) return null;
  // The feed marks a provincial system's own campgrounds; open-map "public" records can be municipal.
  return source === "bc-parks" || String(record.id).startsWith("campsage-") || hostOf(linkOf(record)) === "bcparks.ca" || operator.matches.test(names) ? operator : null;
}

function placeNumbers(operator, record) {
  if (operator === PARKS_CANADA) return PARKS_CANADA_PLACES[String(record.name || "").trim().toLowerCase()];
  if (operator === PROVINCIAL.BC) return BC_PARK_BOOKING[parkSlug(record)];
  return undefined;
}

function parkSlug(record) {
  const link = linkOf(record);
  return hostOf(link) === "bcparks.ca" ? new URL(link).pathname.split("/").filter(Boolean)[0] || "" : "";
}

function searchUrl(operator, numbers, stay, party) {
  const url = new URL(`https://${operator.host}/create-booking/results`);
  const set = (name, value) => url.searchParams.set(name, String(value));
  if (numbers) set("resourceLocationId", numbers[0]);
  set("mapId", numbers ? numbers[1] : operator.rootMap);
  set("searchTabGroupId", operator.tab || 0);
  set("bookingCategoryId", 0);
  set("isReserving", true);
  return withStay(url.toString(), stay, party);
}

/** Puts the visitor's stay in an operator's search link. Links of any other form are returned unchanged. */
export function withStay(link, stay, party = 0) {
  const operator = [PARKS_CANADA, ...Object.values(PROVINCIAL), ...Object.values(STATE_SYSTEMS).flat()].find(({ host }) => host && host === hostOf(link));
  if (!operator || new URL(link).pathname !== "/create-booking/results") return link;
  const url = new URL(link);
  if (stay) {
    url.searchParams.set("startDate", stay.startDate);
    url.searchParams.set("endDate", stay.endDate);
    url.searchParams.set("nights", String(Math.round((Date.parse(stay.endDate) - Date.parse(stay.startDate)) / 86400000)));
  }
  if (operator.people && party) url.searchParams.set("peopleCapacityCategoryCounts", JSON.stringify([[operator.people, null, party, null]]));
  return url.toString();
}

function shortDate(date) {
  return new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}

function listed(items) {
  return items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items[0];
}

function describe(operator, { numbers, record, stay, party }) {
  if (!operator.host) {
    const owner = `${operator.name}${operator.name.endsWith("s") ? "'" : "'s"}`;
    return operator.information ? `Opens ${owner} information page, not a booking search.` : `Opens ${owner} ${operator.pageKind || "booking page"}. Enter your park and dates there.`;
  }
  const filled = [numbers && "the park", stay && `${shortDate(stay.startDate)} to ${shortDate(stay.endDate)}`, operator.people && party && `${party} ${party === 1 ? "person" : "people"}`].filter(Boolean);
  const left = [!numbers && (record ? `choose ${record.name}` : "choose a park"), !stay && "add your dates", "pick your equipment"].filter(Boolean);
  return `${filled.length ? `Fills in ${listed(filled)}. ` : ""}There, ${listed(left)}.${stay?.firstFit ? " These are the first dates that fit your window." : ""}`;
}

function build(operator, { record, stay, party }) {
  const numbers = record ? placeNumbers(operator, record) : undefined;
  const alert = operator.alert || null;
  if (operator === PROVINCIAL.BC && !numbers) {
    const page = { operator: operator.name, prefilled: false, bookable: true, canAlert: Boolean(alert), alert };
    const slug = record ? parkSlug(record) : "";
    if (!slug) return { ...page, url: operator.page, note: "Opens the BC Parks booking site. Enter your park and dates there." };
    if (BC_PARK_OTHER_BOOKING.has(slug)) return { ...page, url: linkOf(record), note: "Opens the park's page, which has its own booking link." };
    return { ...page, url: linkOf(record), bookable: false, canAlert: false, alert: null, note: "Opens the park's page. We found no online booking link there, so check how its campsites are assigned." };
  }
  const latest = new Date();
  if (operator.monthsAhead) latest.setUTCMonth(latest.getUTCMonth() + operator.monthsAhead);
  const tooEarly = operator.monthsAhead && stay && stay.startDate > latest.toISOString().slice(0, 10);
  return {
    operator: operator.name,
    url: operator.host ? searchUrl(operator, numbers, stay, party) : operator.page,
    prefilled: Boolean(operator.host && (numbers || stay)),
    bookable: !operator.information,
    // Before bookings open there is nothing to be told about yet.
    canAlert: Boolean(alert) && !tooEarly,
    note: `${describe(operator, { numbers, record, stay, party })}${tooEarly ? ` ${operator.name} takes bookings up to ${operator.monthsAhead} months ahead, so these dates aren't bookable yet.` : ""}`,
    alert,
  };
}

/** Where to check a campground officially, what the link fills in, and the operator's own alert. */
export function officialCheck(record, { stay = null, party = 0 } = {}) {
  const operator = operatorOf(record);
  return operator && build(operator, { record, stay, party });
}

export function hasStateChecks(region) {
  return Object.hasOwn(STATE_SYSTEMS, region);
}

/** The booking systems that cover a province, territory or state, for people who haven't picked a campground. */
export function regionChecks(region, { stay = null, party = 0 } = {}) {
  return (STATE_SYSTEMS[region] || [PROVINCIAL[region], PARKS_CANADA]).filter(Boolean).map((operator) => build(operator, { stay, party }));
}
