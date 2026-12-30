export const LAYER_SOURCES = {
  fires: [
    { label: "National Interagency Fire Center (WFIGS)", url: "https://data-nifc.opendata.arcgis.com/", country: "US" },
    { label: "BC Wildfire Service, Open Government Licence – British Columbia", url: "https://catalogue.data.gov.bc.ca/dataset/bc-wildfire-fire-locations-current", country: "CA" },
    { label: "Natural Resources Canada CWFIS, Open Government Licence – Canada", url: "https://cwfis.cfs.nrcan.gc.ca/", country: "CA" },
  ],
  ev: [
    { label: "U.S. DOE / NLR and Bureau of Transportation Statistics", url: "https://afdc.energy.gov/stations", country: "US" },
  ],
};

export const EV_MINIMUM_ZOOM = 8;

/** Rounds the visible area outward to a fixed grid, so nearby views share one cached response. */
export function gridBounds({ west, south, east, north }, step = 1) {
  const down = (value) => Math.floor(value / step) * step;
  const up = (value) => Math.ceil(value / step) * step;
  return { west: Math.max(down(west), -180), south: Math.max(down(south), -85), east: Math.min(up(east), 180), north: Math.min(up(north), 85) };
}
