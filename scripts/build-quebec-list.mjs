// Turns Quebec's official campground list into the small file the app ships.
// 1. Download the CSV from https://www.donneesquebec.ca/recherche/dataset/sit-quebec-campings
// 2. node scripts/build-quebec-list.mjs <file.csv> <download date, YYYY-MM-DD>
import { readFile, writeFile } from "node:fs/promises";

const SMALL = new Set(["de", "du", "des", "la", "le", "les", "et", "à", "au", "aux", "sur", "en", "chez", "sous", "un", "une", "pour"]);
const CAPITALS = new Set(["RV", "VR", "KOA", "ZEC", "SEPAQ", "SÉPAQ", "II", "III", "IV", "INC"]);

function parseCsv(text) {
  const rows = [[]];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character !== '"') field += character;
      else if (text[index + 1] === '"') { field += '"'; index += 1; } else quoted = false;
    } else if (character === '"') quoted = true;
    else if (character === ";" || character === "\n") {
      rows.at(-1).push(field.replace(/\r$/, ""));
      field = "";
      if (character === "\n") rows.push([]);
    } else field += character;
  }
  if (field) rows.at(-1).push(field);
  const [header, ...body] = rows.filter((row) => row.length > 1);
  return body.map((row) => Object.fromEntries(header.map((name, index) => [name.replace(/^\uFEFF/, ""), (row[index] || "").trim()])));
}

/** The list is in capitals. "CAMPING DE L'ÎLE" becomes "Camping de l'Île". */
export function readableName(value) {
  const name = value.replace(/\s+/g, " ").replace(/\s*-\s*S[ÉE]PAQ\s*$/i, "").trim();
  if (name !== name.toLocaleUpperCase("fr-CA")) return name;
  return name.replace(/[\p{L}\p{N}]+/gu, (word, at) => {
    if (CAPITALS.has(word)) return word;
    const lower = word.toLocaleLowerCase("fr-CA");
    const before = name.slice(0, at);
    const after = name.slice(at + word.length);
    if (at && SMALL.has(lower)) return lower;
    if (/^[ldjnsqm]$/.test(lower) && /^['’]/.test(after)) return at ? lower : word;
    if (lower === "s" && /['’]$/.test(before)) return lower;
    return lower.charAt(0).toLocaleUpperCase("fr-CA") + lower.slice(1);
  });
}

function website(value) {
  const text = /^www\./i.test(value) ? `http://${value}` : value;
  try {
    const url = new URL(text);
    if (!["http:", "https:"].includes(url.protocol) || !url.hostname.includes(".") || url.username) return "";
    if (/(^|\.)sepaq\.com$/.test(url.hostname)) {
      url.protocol = "https:";
      url.hostname = "www.sepaq.com";
    }
    return url.toString();
  } catch {
    return "";
  }
}

export function quebecRecords(text) {
  const records = new Map();
  for (const row of parseCsv(text)) {
    // Parks Canada's own list has these.
    if (/PARC NATIONAL DU CANADA/i.test(row.NomEtablissement)) continue;
    const latitude = Number(row.Latitude);
    const longitude = Number(row.Longitude);
    // No campsites means only cabins or ready-to-camp tents.
    if (!row.IdentifiantUnique || !row.NomEtablissement || !(Number(row.NombreSitesACamper) > 0)) continue;
    if (!(latitude > 44.9 && latitude < 62.7 && longitude > -79.9 && longitude < -57)) continue;
    records.set(row.IdentifiantUnique, {
      id: `qc-${row.IdentifiantUnique.toLowerCase()}`,
      name: readableName(row.NomEtablissement),
      town: row.Municipalite,
      latitude: Number(latitude.toFixed(5)),
      longitude: Number(longitude.toFixed(5)),
      website: website(row.SiteInternet),
      sepaq: /S[ÉE]PAQ/i.test(row.NomEtablissement) || /(^|\.)sepaq\.com$/.test(new URL(website(row.SiteInternet) || "https://none.invalid").hostname),
    });
  }
  return [...records.values()].sort((first, second) => first.name.localeCompare(second.name, "fr-CA") || first.id.localeCompare(second.id));
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const [, , file, date] = process.argv;
  if (!file || !/^\d{4}-\d{2}-\d{2}$/.test(date || "")) throw new Error("Usage: node scripts/build-quebec-list.mjs <file.csv> <YYYY-MM-DD>");
  const records = quebecRecords(await readFile(file, "utf8"));
  if (records.length < 500) throw new Error(`Only ${records.length} campgrounds found. The file's format may have changed.`);
  const rows = records.map((record) => JSON.stringify([record.id, record.name, record.town, record.latitude, record.longitude, record.website, record.sepaq ? 1 : 0]));
  await writeFile(new URL("../api/_data/quebec-campgrounds.js", import.meta.url), `// Contains information from "Campings - Système d'information touristique Québec", Ministère du Tourisme du Québec,
// licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Not covered by this project's MIT licence.
// Changed by OpenCamp: shortened to these columns, names put in lower case, places with no campsites left out.
// Written by scripts/build-quebec-list.mjs; don't edit by hand.
export const RETRIEVED = "${date}";
// id, name, town, latitude, longitude, website, run by Sépaq
export const QUEBEC_CAMPGROUNDS = [
${rows.join(",\n")},
];
`);
  console.log(`${records.length} campgrounds, ${records.filter((record) => record.sepaq).length} run by Sépaq, ${records.filter((record) => !record.website).length} without a website`);
}
