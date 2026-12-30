const EARTH_RADIUS_MILES = 3958.8;

export function distanceMiles(from, to) {
  if (!from || !to) return Number.POSITIVE_INFINITY;
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const latitudeDelta = radians(to.lat - from.lat);
  const longitudeDelta = radians(to.lng - from.lng);
  const latitude1 = radians(from.lat);
  const latitude2 = radians(to.lat);
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(latitude1) * Math.cos(latitude2) * Math.sin(longitudeDelta / 2) ** 2;
  return EARTH_RADIUS_MILES * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

export function nearbyCampgrounds(current, allCampgrounds, limit = 4) {
  if (!current) return [];
  return allCampgrounds
    .filter((campground) => campground.id !== current.id)
    .map((campground) => ({ ...campground, distance: distanceMiles(current, campground) }))
    .sort((first, second) => first.distance - second.distance)
    .slice(0, Math.max(0, limit));
}

export function summarizeSignalReports(reports = []) {
  return ["AT&T", "T-Mobile", "Verizon", "Other"].map((carrier) => {
    const matching = reports.filter((report) => report.carrier === carrier);
    const average = matching.length
      ? matching.reduce((total, report) => total + Number(report.strength || 0), 0) / matching.length
      : null;
    return { carrier, average, count: matching.length };
  });
}
