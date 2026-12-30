// Builds api/_data/overture/<province>.js from campground rows taken out of Overture Maps.
//   node scripts/build-overture-lists.mjs <rows.json> <Overture release>
// See "Refreshing the Overture list" in the README for the rows, their borders and the download cap.
import { mkdir, readFile, writeFile } from "node:fs/promises";

// Left alone: Quebec's official list already holds its registered campgrounds, private ones included.
const COVERED = new Set(["QC"]);
// Their provincial parks come from official lists, so only other campgrounds are added.
const OFFICIAL = new Set(["BC", "NS"]);
// Below this many, a province keeps its few examples instead.
const FEWEST = 10;

// Where Parks Canada's own list has no campgrounds, its drive-in campgrounds come from here.
const NO_PARKS_CANADA_LIST = new Set(["PE", "SK", "NT", "YT"]);
// Read one by one and left out: children's, church and event camps, lodgings, wild sites, and national or BC park
// campgrounds that carry no operator. A name rule would take real campgrounds with them.
const REVIEWED_OUT = new Set([
  "n3273900297", // Bagwa Lake Campsite, reached by canoe
  "n3273900298", // Lily Lake Campsite, reached by canoe
  "w143292536", // Dauphin's Countryfest Campground
  "w77588552", // Grey Owl Estates Cabin Area
  "r14518066", // Tim Horton Camp Whiteshell
  "n2449503858", // Maskwa Project
  "w1032399789", // Aurora Village
  "w964797639", // B.Dene Adventures
  "n9414360446", // Kuvluraq (Simpson Point)
  "w141719609", // Berry Hill Campground
  "r1919866", // Green Point Campground
  "w1093789912", // Shallow Bay Campground
  "n6133771513", // The Next Ridge Outfitting Company Ltd.
  "w704292161", // Little Bald Head Campsite
  "w704292162", // Miner Point Campsite
  "w1136751261", // Cannontown Campground
  "w493745266", // Lakeview Campground
  "w871559029", // Makeba Restaurant Camp Ground
  "w1458184619", // Cains River Campsite Cluster
  "w1458187578", // Salmon Brook Campsite Cluster
  "w116983043", // Ceilidh's Variety
  "w308317826", // Lower Chalet A
  "w688027002", // Prairie View Park Mobile Home and Campground
  "n3192204494", // Northend Campsite
  "n3192204495", // Sandy Beach
  "n3192204496", // Southend Campsite
  "n3192204497", // Westwind
  "w357008835", // Lake Louise Overflow Campground
  "w1061904038", // Old Town Cottages
  "n11965023523", // North Country Fair
  "r8515762", // Taylor Meadows Campground
  "w883716808", // Robson River Campground
  "n13651206489", // Borrow Pit 1
  "n3470089658", // Keyhole Hot Springs Camp Site
  "n12094365335", // Haida Gwaii Glamping
  "n11249187363", // Sol Sante Club
  "w914871871", // Central Walbran Valley
  "n5866957596", // Bugaboo Creek
  "n14026976901", // Luther Village
  "n2516478109", // LutheRanch
  "w972951348", // Muskoka Woods
  "w55731452", // Saulaine
  "n3790721674", // Teen Ranch
  "n5033360021", // Hoop Dreams
  "n10990043921", // Campfire Muskoka
  "w1581138296", // Anderson Island Camp Site, on Crown land
  "n8044655297", // Ranger Camp Road
  "w97039132", // CAMPULUI ROMANESC
  "n13898764128", // Rainbow Ridge
  "w1144327851", // Blue Water Shiloh Park
  "w68997672", // Hidden Acres
  "w535609900", // Lions Camp Dorset
  "n5397028803", // Minaki Yurt Adventures
  "n823835061", // Maple Leaf Acres
  "n5168390377", // The Oaks Cottages
  "w73928765", // Narrows Lock Campground
]);

// "Site 12", "Group B", "42" and the like are pitches, not campgrounds.
const PITCH = /^(?:(?:back ?country|tent|canoe|walk-?in|paddle-?in|hike-?in|camp|group|primitive|remote|lake|island|emplacement|terrain|rv|cabin)\s*)*(?:(?:camp ?)?(?:site|pitch|spot|loop|section|emplacement|terrain|boucle|unit|area|camp|ground)s?)?\s*(?:no\.?|number|[#№])?\s*[A-Z]{0,3}[-. ]?\d*[A-Z]?(?:\s*[-–&,/]\s*[A-Z]?\d+[A-Z]?)*$/i;
const NUMBERED = /\b(?:camp ?sites?|sites?|pitch|spot|emplacement|tent ?pads?)\s*(?:no\.?|[#№])?\s*[A-Z]?-?\d+[A-Z]?\b|^\d+\b(?!\s*(?:mile|km|st|nd|rd|th))|[#№]\s*\d+|\b[A-Z]{1,3}-?\d{1,4}$/i;
const PRIVATE_NAME = /\b(?:Scouts?|Scouting|Guides?|Girl Guides|BSA|YMCA|YWCA|4-?H|Bible|Christian|Baptist|Lutheran|Methodist|Catholic|Presbyterian|Mennonite|Church|Ministr(?:y|ies)|Jewish|Kids|Youth|InterVarsity|Unicamp|Jeunesse|Compound|Boys?|Girls|Summer Camp|Day Camp|Retreat|Private|Priv[ée]e?|Cadets?|Hunt(?:ing)? Camp|Camp de (?:jour|vacances|chasse)|Colonie|Members? Only|Homeless|Encampment|Tent City|Cub|Beaver Camp|Outdoor (?:Centre|Center|School)|Outfitters?|Lodge|Staff|Residents?|Seasonal|Cottages? Only|Reunion|Army|Military|Garrison|Mission|Bible|Gospel|Pentecostal|Adventist|Salvation|Nudist|Naturist)\b/i;
const DETAILS = ["website", "contact:website", "url", "operator", "fee", "reservation", "phone", "capacity", "capacity:tents", "power_supply", "sanitary_dump_station"];
const CAMP_WORD = /camp|\bRV\b|\bVR\b|\bKOA\b|park\b|parc\b|resort|trailer|recreation (?:area|site)|provincial|halte|domaine|municipal/i;
/** Why a place is left out, or "" to keep it. */
export function reasonToSkip(row) {
  const { name, tags } = row;
  if (!name?.trim()) return "unnamed";
  if (["private", "no", "military"].includes(tags.access) || tags["operator:type"] === "private" && tags.access === "members" || tags["operator:type"] === "religious" || tags["operator:type"] === "military" || tags.scout === "yes" || tags.permanent_camping === "only" || PRIVATE_NAME.test(name) || PRIVATE_NAME.test(tags.operator || "")) return "private";
  if (tags.disused === "yes" || tags.abandoned === "yes" || /\b(?:closed|abandoned|former)\b|\bferm[ée]\s*\)?$/i.test(name)) return "closed";
  if (/garbage|staff|unoff?icial|unsupervised|overflow camping|boondock|worker|\bgas\b|\bcafe\b|dispersed|wild ?camp|sauvage|^random$|parking|trailhead|crown land/i.test(name)) return "informal";
  if (/^crown land$/i.test(tags.operator || "")) return "informal";
  // A festival and a scout camp whose fields are mapped one by one.
  if (/^(?:Shambhala|Camp Opemikon)$/i.test(tags.operator || "")) return "private";
  if (tags.informal === "yes" || tags.impromptu === "yes") return "informal";
  if (tags.backcountry === "yes" || /^access point/i.test(tags.operator || "") || /back ?country|canoe|kayak|paddle|portage|walk-?in|hike-?in|wilderness|hut\b|shelter|lean-?to|backpack|marine trail|BCMT|\bcabins?$/i.test(name)) return "backcountry";
  if (tags.group_only === "yes" || /\bgroup\b|groupe/i.test(name)) return "group";
  if (PITCH.test(name.trim()) || NUMBERED.test(name)) return "pitch";
  if (!/\p{L}{3}/u.test(name)) return "pitch";
  // "Culture Camp" and "Onondaga Camp" are rarely campgrounds, unless they take RVs, are a town's or are BC recreation sites.
  if (/\bcamp$/i.test(name) && tags.caravans !== "yes" && !/tourist|municipal|^Carson's Camp$/i.test(name) && !/sitesandtrailsbc\.ca/.test(tags.website || "")) return "private";
  // "Camp Celtic" is nearly always a summer camp. "Camp Site", "Camping" and "Camp Resort" aren't.
  if (/^camp\s/i.test(name) && !/camp ?(?:site|ground)|camping|resort|\bRV\b|\bpark\b/i.test(name)) return "private";
  if (/\d+\s*[-–]\s*\d+$/.test(name)) return "pitch";
  // A single point that says nothing but its name isn't enough to go on.
  if (row.osm[0] === "n" && !DETAILS.some((key) => tags[key])) return "unclear";
  // A bare name such as "Elk River" needs something else to show it is a campground.
  if (!CAMP_WORD.test(name) && !DETAILS.some((key) => tags[key])) return "unclear";
  return "";
}

const AGENCIES = {
  AB: ["Alberta Parks", /Alberta Parks|(?:Government|Province) of Alberta/i, "albertaparks.ca"],
  BC: ["BC Parks", /\bB\.?C\.? Parks|British Columbia Parks/i, "bcparks.ca"],
  MB: ["Manitoba Parks", /Manitoba Parks|(?:Government|Province) of Manitoba|Manitoba (?:Conservation|Sustainable)/i, "gov.mb.ca"],
  NB: ["Parks New Brunswick", /Parks (?:New Brunswick|NB)|(?:Government|Province) of New Brunswick|Tourism New Brunswick/i, "parcsnbparks.ca"],
  NL: ["Newfoundland and Labrador Parks", /Newfoundland and Labrador Parks|Parks ?NL|(?:Government|Province) of Newfoundland/i, "parksnl.ca"],
  NS: ["Nova Scotia Parks", /Nova Scotia (?:Provincial )?Parks|(?:Government|Province) of Nova Scotia/i, "parks.novascotia.ca"],
  NT: ["NWT Parks", /NWT Parks|Government of (?:the )?Northwest Territories/i, "nwtparks.ca"],
  NU: ["Nunavut Parks", /Nunavut Parks|Government of Nunavut/i, "nunavutparks.com"],
  ON: ["Ontario Parks", /Ontario Parks/i, "ontarioparks.ca"],
  PE: ["PEI Provincial Parks", /PEI (?:Provincial )?Parks|Government of (?:PEI|Prince Edward Island)/i],
  SK: ["Saskatchewan Parks", /Saskatchewan (?:Provincial )?Parks|(?:Government|Province) of Saskatchewan/i, "saskparks.com"],
  YT: ["Yukon Parks", /Yukon (?:Territorial )?Parks|Yukon Government|Government of Yukon/i, "yukon.ca"],
};
const PROVINCIAL_NAME = /(?:Provincial|Territorial) (?:Park|Recreation Area|Camp ?ground)|Parc provincial/i;
const PARK_OPERATOR = /^[^,;]+ (?:Provincial|Territorial) Park$/i;
const BUSINESS = /\b(?:RV|KOA|Kampground|Resort|Motel|Hotel|Inn|Cottages?|Trailer Park|Marina|Chalets?)\b/i;
const PART = /\s+(?:-|–|—|:|\/)\s+(?=\S).*$|,\s+(?:\w+ )?(?:loop|area|section).*$/i;
const GENERIC = /\b(?:provincial|territorial|national|municipal|regional|public|main|park|parc|camp ?grounds?|camping|campsites?|camp|sites?|area|recreation|rv|vr|trailer|tents?|tenting|only|overflow|loop|section|secteur|unit|upper|lower|middle|north|south|east|west|nord|sud|est|ouest|old|new|day use|drop in|family|equestrian|horse|electric|non|powered|serviced|unserviced|and|the|of|at|de|du|des|la|le|les|[a-z]|\d+)\b/g;

const plain = (value) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/['’.]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const core = (value) => plain(value).replace(GENERIC, " ").replace(/\s+/g, " ").trim();
// BC and Ontario park pages at older or second addresses.
const PARK_PAGE = /\/\/(?:www\.)?(?:env\.gov\.bc\.ca\/bcparks|bcparks\.ca|(?:www\.|camping\.)?discovercamping\.ca|ontarioparks\.com|reservations\.ontarioparks\.c)/i;
const hostOf = (link) => { try { return new URL(link).hostname.replace(/^www\./, ""); } catch { return ""; } };

function websiteOf(tags) {
  for (const key of ["website", "contact:website", "url"]) {
    const text = String(tags[key] || "").split(";")[0].trim();
    const link = /^www\./i.test(text) ? `http://${text}` : text;
    if (/^https?:\/\/[^\s"<>]+$/i.test(link) && hostOf(link).includes(".") && !/facebook\.com$|instagram\.com$/.test(hostOf(link))) return link;
  }
  return "";
}

const miles = (first, second) => Math.hypot((second.lng - first.lng) * Math.cos(first.lat * Math.PI / 180), second.lat - first.lat) * 69;

function describe(row) {
  const [agency, pattern, host] = AGENCIES[row.province] || [];
  const website = websiteOf(row.tags);
  const named = String(row.tags.operator || "").trim();
  const operator = named.length < 3 || /^(?:none|owner|commercial|private|unknown)$/i.test(named) ? "" : named;
  const parksCanada = /Parks? Canada|Parcs Canada|National Park\b/i.test(`${operator} ${row.name}`) || /(?:^|\.)(?:parks?\.canada|parcs\.canada|pc\.gc)\.ca$/.test(hostOf(website));
  const provincial = !parksCanada && !BUSINESS.test(row.name) && Boolean(agency) && (pattern.test(operator) || PARK_OPERATOR.test(operator) || PARK_PAGE.test(website) || (host && (hostOf(website) === host || hostOf(website).endsWith(`.${host}`))) || (!operator && PROVINCIAL_NAME.test(row.name)));
  // "Grundy Lake - Balsam Campground" is one part of Grundy Lake.
  const whole = row.name.replace(/\s+/g, " ").trim().replace(PART, "");
  // A loop whose operator is given as "Awenda Provincial Park" is that park.
  const name = PARK_OPERATOR.test(operator) ? operator : core(whole) ? whole : row.name.trim();
  return { id: `osm-${row.osm.split("@")[0]}`, name, lat: row.lat, lng: row.lng, website, provincial, parksCanada, operator: parksCanada ? "Parks Canada" : provincial ? agency : operator.slice(0, 80), weight: (website ? 4 : 0) + (operator ? 2 : 0) + (row.osm[0] === "n" ? 0 : 1) + (whole === row.name.trim() ? 1 : 0) };
}

/** One row per campground: loops, repeats and neighbours under one name become the fullest record. */
export function group(places) {
  const kept = [];
  for (const place of [...places].sort((first, second) => second.weight - first.weight || first.id.localeCompare(second.id))) {
    const same = kept.some((other) => {
      const apart = miles(place, other);
      if (apart < 0.3 || (apart < 3 && place.website && place.website === other.website && new URL(place.website).pathname.length > 1)) return true;
      const [one, two] = [core(place.name), core(other.name)];
      return apart < 5 && (one === two || (Math.min(one.length, two.length) > 4 && (one.startsWith(`${two} `) || two.startsWith(`${one} `))));
    });
    if (!same) kept.push(place);
  }
  return kept.sort((first, second) => first.name.localeCompare(second.name, "en-CA") || first.id.localeCompare(second.id));
}

export function overtureRecords(rows) {
  const left = {};
  const areas = {};
  for (const row of rows) {
    if (COVERED.has(row.province)) continue;
    const place = row.name ? describe(row) : null;
    const reason = REVIEWED_OUT.has(row.osm.split("@")[0]) ? "reviewed" : reasonToSkip(row)
      || (place.parksCanada && !NO_PARKS_CANADA_LIST.has(row.province) ? "parks-canada" : "")
      || (OFFICIAL.has(row.province) && (place.provincial || PROVINCIAL_NAME.test(row.name)) ? "official-list" : "")
      || (core(place.name) ? "" : "generic");
    if (reason) left[reason] = (left[reason] || 0) + 1;
    else (areas[row.province] ??= []).push(place);
  }
  return { left, areas: Object.fromEntries(Object.entries(areas).map(([province, places]) => [province, group(places)])) };
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const [, , file, release] = process.argv;
  if (!file || !/^\d{4}-\d{2}-\d{2}\.\d+$/.test(release || "")) throw new Error("Usage: node scripts/build-overture-lists.mjs <rows.json> <Overture release, such as 2026-12-16.0>");
  const { left, areas } = overtureRecords(JSON.parse(await readFile(file, "utf8")));
  const folder = new URL("../api/_data/overture/", import.meta.url);
  await mkdir(folder, { recursive: true });
  for (const [province, places] of Object.entries(areas)) {
    const note = places.length < FEWEST ? "too few, not written" : "written";
    console.log(province, places.length, `${places.filter((place) => place.provincial).length} provincial, ${places.filter((place) => place.website).length} with a website, ${note}`);
    if (places.length < FEWEST) continue;
    const lines = places.map((place) => JSON.stringify([place.id, place.name, Number(place.lat.toFixed(5)), Number(place.lng.toFixed(5)), place.operator, place.website, place.parksCanada ? 2 : place.provincial ? 1 : 0]));
    await writeFile(new URL(`${province}.js`, folder), `// © OpenStreetMap contributors, Overture Maps Foundation. Overture release ${release}.
// This file is a database under the ODbL 1.0 (https://opendatacommons.org/licenses/odbl/1-0/), not this project's MIT licence.
// Written by scripts/build-overture-lists.mjs; don't edit by hand. Columns: id, name, latitude, longitude, operator, website, 1 for provincial or 2 for Parks Canada.
export default [
${lines.join(",\n")},
];
`);
  }
  console.log("Left out:", left);
}
