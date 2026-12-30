import { distanceMiles } from "./community.js";

const RADIUS_MILES = 60;

export const AREAS = [
  { slug: "banff", name: "Banff", lat: 51.178, lng: -115.571, regions: [["CA", "AB"], ["CA", "BC"]], about: "Rocky Mountain campgrounds around Banff, Lake Louise and Kootenay. Nights stay cold well into June." },
  { slug: "jasper", name: "Jasper", lat: 52.873, lng: -118.081, regions: [["CA", "AB"], ["CA", "BC"]], about: "Campgrounds along the Icefields Parkway and Mount Robson. Check for fire recovery closures before you book." },
  { slug: "tofino", name: "Tofino and Pacific Rim", lat: 49.153, lng: -125.906, regions: [["CA", "BC"]], about: "Beach and rainforest camping on Vancouver Island's west coast. Pack for rain in every season." },
  { slug: "vancouver", name: "Vancouver and Squamish", lat: 49.5, lng: -123.1, regions: [["CA", "BC"], ["US", "WA"]], about: "Weekend campgrounds within a short drive of Vancouver, from Howe Sound to the Fraser Valley." },
  { slug: "okanagan", name: "the Okanagan", lat: 49.6, lng: -119.6, regions: [["CA", "BC"]], about: "Warm lakes and dry hills around Penticton and Kelowna. Summer brings heat and campfire bans." },
  { slug: "algonquin", name: "Algonquin", lat: 45.55, lng: -78.6, regions: [["CA", "ON"]], about: "Lake country east of Huntsville. Ontario Parks bookings aren't connected, so these are places to check yourself." },
  { slug: "cape-breton", name: "Cape Breton", lat: 46.65, lng: -60.65, regions: [["CA", "NS"]], about: "Highland and coastal campgrounds along the Cabot Trail. Many close by the end of October." },
  { slug: "fundy", name: "the Bay of Fundy", lat: 45.6, lng: -64.95, regions: [["CA", "NB"], ["CA", "NS"]], about: "Forest camping close to some of the world's highest tides. Plan beach walks around the tide table." },
  { slug: "mount-rainier", name: "Mount Rainier", lat: 46.852, lng: -121.76, regions: [["US", "WA"]], about: "Forest campgrounds circling the mountain. Higher roads often stay under snow until early summer." },
  { slug: "olympic", name: "Olympic National Park", lat: 47.8, lng: -123.75, regions: [["US", "WA"]], about: "Coast, rainforest and alpine camping on one peninsula. Drives between areas take longer than they look." },
  { slug: "north-cascades", name: "the North Cascades", lat: 48.7, lng: -121.1, regions: [["US", "WA"], ["CA", "BC"]], about: "Steep valleys and lakeside sites along Highway 20, which closes through the pass in winter." },
  { slug: "columbia-gorge", name: "the Columbia Gorge", lat: 45.7, lng: -121.7, regions: [["US", "OR"], ["US", "WA"]], about: "Waterfalls and river campgrounds east of Portland. Expect strong wind on the open eastern side." },
  { slug: "crater-lake", name: "Crater Lake", lat: 42.944, lng: -122.109, regions: [["US", "OR"]], about: "High forest campgrounds with a short season. Snow can cover sites into July." },
  { slug: "redwoods", name: "the Redwoods", lat: 41.4, lng: -124.03, regions: [["US", "CA"], ["US", "OR"]], about: "Old-growth forest beside the far north coast of California. Fog keeps summer days cool." },
  { slug: "lake-tahoe", name: "Lake Tahoe", lat: 39.096, lng: -120.032, regions: [["US", "CA"], ["US", "NV"]], about: "Lakeside and forest campgrounds around the basin. Store all food in the bear box." },
  { slug: "yosemite", name: "Yosemite", lat: 37.749, lng: -119.588, regions: [["US", "CA"]], about: "Valley and high-country campgrounds, plus forest sites outside the gates that are often easier to get." },
  { slug: "big-sur", name: "Big Sur", lat: 36.27, lng: -121.807, regions: [["US", "CA"]], about: "Redwood canyons and ocean bluffs on Highway 1. Slides close the road often, so check your route." },
  { slug: "joshua-tree", name: "Joshua Tree", lat: 33.881, lng: -115.9, regions: [["US", "CA"]], about: "Desert camping among granite boulders. Most campgrounds have no water, so bring your own." },
  { slug: "zion", name: "Zion", lat: 37.298, lng: -113.026, regions: [["US", "UT"], ["US", "AZ"]], about: "Canyon campgrounds near Springdale and higher, cooler sites on the plateau above." },
  { slug: "moab", name: "Moab", lat: 38.573, lng: -109.55, regions: [["US", "UT"], ["US", "CO"]], about: "Red-rock and riverside sites near Arches and Canyonlands. Spring and fall fill first." },
  { slug: "grand-canyon", name: "the Grand Canyon", lat: 36.107, lng: -112.113, regions: [["US", "AZ"]], about: "Rim campgrounds at about 7,000 feet or higher. The two rims are over four hours apart by road." },
  { slug: "rocky-mountain", name: "Rocky Mountain National Park", lat: 40.343, lng: -105.684, regions: [["US", "CO"]], about: "High campgrounds near Estes Park and Grand Lake. Give yourself a day to adjust to the altitude." },
  { slug: "yellowstone", name: "Yellowstone", lat: 44.428, lng: -110.589, regions: [["US", "WY"], ["US", "MT"], ["US", "ID"]], about: "Park campgrounds and nearby national forest sites. Some areas allow only hard-sided campers because of bears." },
  { slug: "glacier", name: "Glacier National Park", lat: 48.76, lng: -113.787, regions: [["US", "MT"], ["CA", "AB"], ["CA", "BC"]], about: "Mountain campgrounds on both sides of the Continental Divide, with Waterton Lakes just over the border." },
  { slug: "great-smoky-mountains", name: "the Great Smoky Mountains", lat: 35.612, lng: -83.49, regions: [["US", "TN"], ["US", "NC"]], about: "Creekside campgrounds under hardwood forest. October leaf season is the hardest time to find a site." },
  { slug: "acadia", name: "Acadia", lat: 44.339, lng: -68.273, regions: [["US", "ME"]], about: "Spruce-shaded camping by the Maine coast. Most campgrounds open in May and close in October." },
];

export function areaBySlug(slug) {
  return AREAS.find((area) => area.slug === slug) || null;
}

/** Everything within the radius, nearest first, with the straight-line distance added. */
export function campgroundsNear(area, records, radius = RADIUS_MILES) {
  return records
    .filter((record) => Number.isFinite(record.latitude) && Number.isFinite(record.longitude))
    .map((record) => ({ ...record, distance: distanceMiles(area, { lat: record.latitude, lng: record.longitude }) }))
    .filter((record) => record.distance <= radius)
    .sort((first, second) => first.distance - second.distance);
}

export { RADIUS_MILES };
