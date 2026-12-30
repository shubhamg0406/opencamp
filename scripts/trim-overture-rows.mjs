// Gives each Overture row its province and drops the ones outside Canada or too close to a border to tell.
//   node scripts/trim-overture-rows.mjs <rows.json> <borders folder> <out.json>
// The folder holds one Statistics Canada outline per province, named b<PRUID>.json. See the README.
import { readFileSync, writeFileSync } from "node:fs";

const [, , rowsFile, folder, outFile] = process.argv;
if (!outFile) throw new Error("Usage: node scripts/trim-overture-rows.mjs <rows.json> <borders folder> <out.json>");
const CODES = { 10: "NL", 11: "PE", 12: "NS", 13: "NB", 24: "QC", 35: "ON", 46: "MB", 47: "SK", 48: "AB", 59: "BC", 60: "YT", 61: "NT", 62: "NU" };
const NAMES = {
  AB: /^(AB|Alberta)$/i, BC: /^(BC|British Columbia)$/i, MB: /^(MB|Manitoba)$/i, NB: /^(NB|New Brunswick|Nouveau-Brunswick)$/i,
  NL: /^(NL|Newfoundland.*)$/i, NS: /^(NS|Nova Scotia)$/i, NT: /^(NT|Northwest Territories)$/i, NU: /^(NU|Nunavut)$/i, ON: /^(ON|Ontario)$/i,
  PE: /^(PE|PEI|Prince Edward Island)$/i, QC: /^(QC|Qu[eé]bec)$/i, SK: /^(SK|Saskatchewan)$/i, YT: /^(YT|Yukon.*)$/i,
};
// The outlines are simplified by about 100 metres.
const MARGIN_KM = 0.5;

const areas = Object.entries(CODES).map(([number, code]) => {
  const { type, coordinates } = JSON.parse(readFileSync(`${folder}/b${number}.json`, "utf8")).features[0].geometry;
  return { code, polygons: type === "MultiPolygon" ? coordinates : [coordinates] };
});

function inRing(x, y, ring) {
  let within = false;
  for (let index = 0, last = ring.length - 1; index < ring.length; last = index, index += 1) {
    const [ax, ay] = ring[index];
    const [bx, by] = ring[last];
    if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) within = !within;
  }
  return within;
}

const inside = (x, y, { polygons }) => polygons.some(([outer, ...holes]) => inRing(x, y, outer) && !holes.some((hole) => inRing(x, y, hole)));

function kilometresToEdge(x, y, { polygons }) {
  const across = 111.32 * Math.cos((y * Math.PI) / 180);
  let nearest = Infinity;
  for (const ring of polygons.flat()) {
    for (let index = 1; index < ring.length; index += 1) {
      const ax = (ring[index - 1][0] - x) * across;
      const ay = (ring[index - 1][1] - y) * 110.57;
      const dx = (ring[index][0] - x) * across - ax;
      const dy = (ring[index][1] - y) * 110.57 - ay;
      const along = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      nearest = Math.min(nearest, Math.hypot(ax + along * dx, ay + along * dy));
    }
  }
  return nearest;
}

const kept = [];
const dropped = { outside: 0, nearBorder: 0, addressDisagrees: 0 };
for (const row of JSON.parse(readFileSync(rowsFile, "utf8"))) {
  const area = areas.find((candidate) => inside(row.lng, row.lat, candidate));
  const address = String(row.tags["addr:province"] || row.tags["addr:state"] || "").trim();
  const told = Object.keys(NAMES).find((code) => NAMES[code].test(address));
  if (!area) dropped.outside += 1;
  else if (address && told !== area.code) dropped.addressDisagrees += 1;
  else if (told !== area.code && kilometresToEdge(row.lng, row.lat, area) < MARGIN_KM) dropped.nearBorder += 1;
  else kept.push({ ...row, province: area.code });
}
writeFileSync(outFile, JSON.stringify(kept));
console.log(`${kept.length} kept`, dropped);
