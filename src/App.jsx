import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  BookOpen,
  CalendarDays,
  Check,
  ChevronRight,
  CircleHelp,
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSun,
  Clock3,
  Copy,
  ExternalLink,
  Filter,
  Flame,
  LocateFixed,
  Map,
  MapPin,
  MessageSquare,
  Mountain,
  Navigation,
  Radio,
  Search,
  Share2,
  Snowflake,
  Route,
  SlidersHorizontal,
  Sun,
  TentTree,
  Trees,
  Users,
  Waves,
  Wind,
  X,
  Zap,
} from "lucide-react";
import { CircleMarker, MapContainer, Popup, TileLayer, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import { campgrounds, filterOptions } from "./data/campgrounds.js";
import { campingGuides } from "./data/guides.js";
import { tripPresets } from "./data/trips.js";
import { canadaDirectoryFallback } from "./data/directoryCampgrounds.js";
import { LISTED_STATES } from "./lib/placeLists.js";
import { planningDateBounds, windowMatchesPreferences } from "./lib/availability.js";
import { fetchLiveAvailabilityPages } from "./lib/liveAvailability.js";
import { reconcileAvailabilityHistory } from "./lib/availabilityHistory.js";
import { distanceMiles, nearbyCampgrounds, summarizeSignalReports } from "./lib/community.js";
import { explainScanWarning,
  LIVE_SORT_MODES,
  PARK_LEVELS,
  describeOpeningSites,
  distanceFrom,
  fullCampgroundLabel,
  fullCampgrounds,
  matchesNights,
  matchesParkLevel,
  openingsForNights,
  sortLiveFacilities,
} from "./lib/liveResults.js";
import { alertTarget } from "./lib/emailAlerts.js";
import { ActivitySelect, activityNote, useActivityFilter } from "./components/ActivityFilter.jsx";
import { AreaView } from "./components/AreaPages.jsx";
import { EmailAlertsView, EmailDeliveryNote, readEmailLink, requestEmailAlert, WatchEmailForm } from "./components/EmailAlerts.jsx";
import { StateParkPlaces } from "./components/StateParkPlaces.jsx";
import { NearbyLimits, NearbyPicker, NearbyResults, NearbySource, PlaceChoices, searchPoint, useNearbyOpenings, useNearbyResults } from "./components/NearbyOpenings.jsx";
import { beyondFeed, CANADIAN_PROVINCES, checkedAge, DEFAULT_RADIUS, filtersNotApplied, nearPlace, placesIn, RADIUS_CHOICES } from "./lib/nearby.js";
import { OfficialCheck, RegionChecks, StayContext, useOfficialCheck } from "./components/OfficialCheck.jsx";
import { hasStateChecks, MAX_PARTY, officialCheck, operatorOf, stayToCheck, withStay } from "./lib/officialBooking.js";
import { MapOverlays, OverlayNotes } from "./components/MapOverlays.jsx";
import { normalizeForecast, openMeteoForecastUrl, weatherKind } from "./lib/weather.js";

const VIEWS = { LIST: "list", MAP: "map", DIRECTORY: "directory", ALERTS: "alerts", DETAIL: "detail", GUIDES: "guides", TRIPS: "trips", NEAR: "near", EMAIL: "email-alerts" };

// Each view has a real address, so a page can be bookmarked, shared and reopened with
// the browser's back button instead of living behind a query parameter.
const VIEW_PATHS = {
  [VIEWS.LIST]: "/list",
  [VIEWS.MAP]: "/map",
  [VIEWS.DIRECTORY]: "/directory",
  [VIEWS.ALERTS]: "/watches",
  [VIEWS.GUIDES]: "/guides",
  [VIEWS.TRIPS]: "/trips",
  [VIEWS.DETAIL]: "/campground",
  [VIEWS.NEAR]: "/near",
  [VIEWS.EMAIL]: "/email-alerts",
};

const PATH_VIEWS = new globalThis.Map([
  ["", VIEWS.LIST], ["/", VIEWS.LIST], ["/list", VIEWS.LIST], ["/camp", VIEWS.LIST],
  ["/map", VIEWS.MAP], ["/camp/map", VIEWS.MAP],
  ["/directory", VIEWS.DIRECTORY], ["/camp/directory", VIEWS.DIRECTORY],
  ["/watches", VIEWS.ALERTS], ["/camp/watchlist", VIEWS.ALERTS], ["/camp/alerts", VIEWS.ALERTS],
  ["/guides", VIEWS.GUIDES], ["/camp/guides", VIEWS.GUIDES],
  ["/trips", VIEWS.TRIPS], ["/camp/trips", VIEWS.TRIPS],
  ["/near", VIEWS.NEAR], ["/email-alerts", VIEWS.EMAIL],
  ["/campground", VIEWS.DETAIL], ["/camp/site", VIEWS.DETAIL],
]);

function viewForPath(pathname = "") {
  const normalized = String(pathname).replace(/\/+$/, "").toLowerCase();
  if (/^\/near\/[a-z-]+$/.test(normalized)) return VIEWS.NEAR;
  return PATH_VIEWS.get(normalized) || null;
}

function areaSlugForPath(pathname = "") {
  return String(pathname).toLowerCase().match(/^\/near\/([a-z-]+)\/?$/)?.[1] || "";
}

const DIRECTORY_STATES = [
  ["", "All states"], ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"],
  ["CA", "California"], ["CO", "Colorado"], ["CT", "Connecticut"], ["DE", "Delaware"], ["FL", "Florida"],
  ["GA", "Georgia"], ["HI", "Hawaii"], ["ID", "Idaho"], ["IL", "Illinois"], ["IN", "Indiana"],
  ["IA", "Iowa"], ["KS", "Kansas"], ["KY", "Kentucky"], ["LA", "Louisiana"], ["ME", "Maine"],
  ["MD", "Maryland"], ["MA", "Massachusetts"], ["MI", "Michigan"], ["MN", "Minnesota"], ["MS", "Mississippi"],
  ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"], ["NV", "Nevada"], ["NH", "New Hampshire"],
  ["NJ", "New Jersey"], ["NM", "New Mexico"], ["NY", "New York"], ["NC", "North Carolina"], ["ND", "North Dakota"],
  ["OH", "Ohio"], ["OK", "Oklahoma"], ["OR", "Oregon"], ["PA", "Pennsylvania"], ["RI", "Rhode Island"],
  ["SC", "South Carolina"], ["SD", "South Dakota"], ["TN", "Tennessee"], ["TX", "Texas"], ["UT", "Utah"],
  ["VT", "Vermont"], ["VA", "Virginia"], ["WA", "Washington"], ["WV", "West Virginia"], ["WI", "Wisconsin"], ["WY", "Wyoming"],
];
const DIRECTORY_QUICK_STATES = ["CA", "OR", "WA", "CO", "UT", "MT", "ID", "WY", "AZ"];
const DIRECTORY_PROVINCES = [
  ["", "All provinces and territories"], ["AB", "Alberta"], ["BC", "British Columbia"], ["MB", "Manitoba"],
  ["NB", "New Brunswick"], ["NL", "Newfoundland and Labrador"], ["NS", "Nova Scotia"], ["NT", "Northwest Territories"],
  ["NU", "Nunavut"], ["ON", "Ontario"], ["PE", "Prince Edward Island"], ["QC", "Quebec"],
  ["SK", "Saskatchewan"], ["YT", "Yukon"],
];
const DIRECTORY_QUICK_PROVINCES = ["BC", "AB", "ON", "QC", "NS", "NB", "YT"];
const CANADIAN_REGIONS_FOR_WATCH = new Set(DIRECTORY_PROVINCES.slice(1).map(([code]) => code));

function readInitialParam(name, fallback = "") {
  if (typeof window === "undefined") return fallback;
  return new URLSearchParams(window.location.search).get(name) || fallback;
}

function normalizedCampgroundName(value = "") {
  return String(value)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("en-CA")
    .replace(/\b(the|national|provincial|territorial|state|park|parks|campground|campgrounds|camping|site|sites)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function campgroundMatchScore(liveFacility, directoryFacility) {
  const liveName = normalizedCampgroundName(liveFacility.name);
  const directoryName = normalizedCampgroundName(directoryFacility.name);
  if (!liveName || !directoryName) return 0;
  const sourceMatches = liveFacility.source === directoryFacility.directorySource
    || (liveFacility.source === "bc-parks" && directoryFacility.directorySource === "provincial");
  if (!sourceMatches) return 0;
  if (liveName === directoryName) return 100;
  if (liveName.includes(directoryName) || directoryName.includes(liveName)) return 80;
  const liveTokens = new Set(liveName.split(" ").filter((token) => token.length > 2));
  const directoryTokens = new Set(directoryName.split(" ").filter((token) => token.length > 2));
  const shared = [...liveTokens].filter((token) => directoryTokens.has(token)).length;
  return shared >= 2 ? shared * 10 : 0;
}

function loadWatches() {
  try {
    return JSON.parse(window.localStorage.getItem("opencamp-watches") || "[]");
  } catch {
    return [];
  }
}

function loadCommunityIntel() {
  try {
    return JSON.parse(window.localStorage.getItem("opencamp-community-intel") || "{}");
  } catch {
    return {};
  }
}

/** Canadian and some state parks have no source OpenCamp may poll, so their watches are bookmarks. */
function isBookmarkWatch(watch) {
  if (CANADIAN_PROVINCES.has(watch.kind === "area" ? watch.stateFilter : watch.state) || watch.country === "CA") return true;
  return watch.kind !== "area" && Boolean(operatorOf(watch));
}

const usStateCodesForActivity = new Set(DIRECTORY_STATES.slice(1).map(([code]) => code));

export function App() {
  const requestedView = readInitialParam("view", "");
  const initialView = (typeof window !== "undefined" && viewForPath(window.location.pathname))
    || (Object.values(VIEWS).includes(requestedView) ? requestedView : VIEWS.LIST);
  const [view, setView] = useState(initialView);
  const [selectedCampground, setSelectedCampground] = useState(() => campgrounds.find((campground) => campground.id === readInitialParam("campground")) || campgrounds[0]);
  const [directoryCampgrounds, setDirectoryCampgrounds] = useState(campgrounds);
  const [query, setQuery] = useState(() => readInitialParam("q"));
  const initialFilter = readInitialParam("filter", "All open");
  const [activeFilter, setActiveFilter] = useState(filterOptions.includes(initialFilter) ? initialFilter : "All open");
  const [filtersVisible, setFiltersVisible] = useState(true);
  const [sortMode, setSortMode] = useState(() => {
    const requested = readInitialParam("sort", "soonest");
    return LIVE_SORT_MODES.some(([value]) => value === requested) || requested === "recommended"
      ? requested
      : "soonest";
  });
  const [parkLevel, setParkLevel] = useState(() => {
    const requested = readInitialParam("level", "all");
    return PARK_LEVELS.some(([value]) => value === requested) ? requested : "all";
  });
  const [areaSlug, setAreaSlug] = useState(() => (typeof window === "undefined" ? "" : areaSlugForPath(window.location.pathname)));
  const [emailLink, setEmailLink] = useState(() => (typeof window === "undefined" ? readEmailLink() : readEmailLink(window.location.hash)));
  const [activityFilter, setActivityFilter] = useState(() => readInitialParam("activity"));
  const [nearSlug, setNearSlug] = useState(() => (nearPlace(readInitialParam("near")) ? readInitialParam("near") : ""));
  const [nearRadius, setNearRadius] = useState(() => (RADIUS_CHOICES.includes(Number(readInitialParam("radius"))) ? Number(readInitialParam("radius")) : DEFAULT_RADIUS));
  const [party, setParty] = useState(() => Math.min(Math.max(Math.round(Number(readInitialParam("people", "2"))) || 2, 1), MAX_PARTY));
  const [resultNights, setResultNights] = useState(() => Math.min(Math.max(Number(readInitialParam("minNights", "0")) || 0, 0), 7));
  const [minimumNights, setMinimumNights] = useState(Number(readInitialParam("nights", "1")) || 1);
  const [minimumSites, setMinimumSites] = useState(Number(readInitialParam("sites", "1")) || 1);
  const [adjacentOnly, setAdjacentOnly] = useState(readInitialParam("adjacent") === "1");
  const [stateFilter, setStateFilter] = useState(readInitialParam("state", "All states"));
  const [siteTypeFilter, setSiteTypeFilter] = useState(readInitialParam("siteType", "Any site"));
  const [featureFilter, setFeatureFilter] = useState(readInitialParam("feature", "Any feature"));
  const [carrierFilter, setCarrierFilter] = useState(readInitialParam("carrier", "Any carrier"));
  const [dateFromFilter, setDateFromFilter] = useState(readInitialParam("from"));
  const [dateToFilter, setDateToFilter] = useState(readInitialParam("to"));
  const [exactDatesFilter, setExactDatesFilter] = useState(readInitialParam("exact", "1") !== "0");
  const [tripStopIds, setTripStopIds] = useState(() => readInitialParam("stops").split(",").filter((id) => campgrounds.some((campground) => campground.id === id)));
  const [directoryQuery, setDirectoryQuery] = useState(() => readInitialParam("directoryQuery"));
  const [directoryCountry, setDirectoryCountry] = useState(() => readInitialParam("directoryCountry", "US"));
  const [directoryState, setDirectoryState] = useState(() => readInitialParam("directoryState"));
  const [directorySource, setDirectorySource] = useState(() => readInitialParam("directorySource", "all"));
  const [directoryPage, setDirectoryPage] = useState(() => Math.max(Number(readInitialParam("directoryPage", "1")) || 1, 1));
  const [userLocation, setUserLocation] = useState(null);
  const [systemStatus, setSystemStatus] = useState({ ridb: false, email: false, storage: false });
  const [watches, setWatches] = useState(loadWatches);
  const [communityIntel, setCommunityIntel] = useState(loadCommunityIntel);
  const [toast, setToast] = useState("");
  const [watchScanResults, setWatchScanResults] = useState({});
  const previousWatchCounts = useRef(new globalThis.Map());

  const scanSavedWatches = useCallback(async () => {
    const bookmarks = watches.filter(isBookmarkWatch);
    if (bookmarks.length) {
      setWatchScanResults((current) => ({ ...current, ...Object.fromEntries(bookmarks.map((watch) => [watch.id, { status: "not-checked", count: 0, lastCheckedAt: "" }])) }));
    }
    const scanable = watches.filter((watch) => watch.dateFrom && watch.dateTo && !isBookmarkWatch(watch));
    const missingDates = watches.filter((watch) => (!watch.dateFrom || !watch.dateTo) && !isBookmarkWatch(watch));
    if (missingDates.length) {
      setWatchScanResults((current) => ({
        ...current,
        ...Object.fromEntries(missingDates.map((watch) => [watch.id, { status: "needs-dates", count: 0, lastCheckedAt: "" }])),
      }));
    }
    if (!scanable.length) return;

    setWatchScanResults((current) => ({
      ...current,
      ...Object.fromEntries(scanable.map((watch) => [watch.id, { ...(current[watch.id] || {}), status: "scanning" }])),
    }));

    const groups = new globalThis.Map();
    scanable.forEach((watch) => {
      const region = watch.kind === "area" ? watch.stateFilter : watch.state;
      const targetId = watch.kind === "area" ? "" : watch.targetId;
      const searchMode = watch.flexible || (watch.kind === "area" && (watch.exactDates === false || watch.weekendsOnly)) ? "flexible" : "exact";
      const key = [watch.country || "US", region || "", watch.provider || "", targetId || "", watch.dateFrom, watch.dateTo, watch.minimumSites || 1, searchMode, watch.nights || 1, watch.weekendsOnly ? "weekends" : "all-days", watch.siteType || "Any site"].join("|");
      const group = groups.get(key) || { watches: [], country: watch.country || "US", region, provider: watch.provider, targetId, dateFrom: watch.dateFrom, dateTo: watch.dateTo, minimumSites: watch.minimumSites || 1, searchMode, minimumNights: watch.nights || 1, weekendsOnly: Boolean(watch.weekendsOnly), siteType: watch.siteType || "Any site" };
      group.watches.push(watch);
      groups.set(key, group);
    });

    await Promise.all([...groups.values()].map(async (group) => {
      const parameters = new URLSearchParams({
        country: group.country,
        startDate: group.dateFrom,
        endDate: group.dateTo,
        minimumSites: String(group.minimumSites),
        searchMode: group.searchMode,
      });
      if (group.searchMode === "flexible") parameters.set("minimumNights", String(group.minimumNights));
      if (group.weekendsOnly) parameters.set("weekendsOnly", "1");
      if (group.siteType !== "Any site") parameters.set("siteType", group.siteType);
      if (group.region && group.region !== "All states") parameters.set("region", group.region);
      if (group.provider) parameters.set("provider", group.provider);
      if (group.targetId) parameters.set("targetId", String(group.targetId));
      try {
        const payload = await fetchLiveAvailabilityPages(parameters, { maxPages: group.targetId ? 1 : 20 });
        // Reaching no campground is a failed check, not a full one.
        if (!payload.coverage?.scanned) throw new Error(explainScanWarning(payload.warnings?.[0]));
        const checkedAt = payload.fetchedAt || new Date().toISOString();
        setWatchScanResults((current) => {
          const next = { ...current };
          group.watches.forEach((watch) => {
            const facility = watch.kind === "area" ? null : (payload.facilities || []).find((item) => item.id === watch.id
              || (watch.targetId && String(item.resourceLocationId || item.facilityId) === String(watch.targetId))
              || normalizedCampgroundName(item.name) === normalizedCampgroundName(watch.name));
            const count = watch.kind === "area" ? (payload.facilities || []).length : Number(facility?.availableSiteCount || 0);
            const previous = previousWatchCounts.current.get(watch.id);
            if (previous === 0 && count > 0 && "Notification" in window && Notification.permission === "granted") {
              new Notification(`${watch.name} has availability`, { body: `${count} ${count === 1 ? "site" : "sites"} found for ${watch.dateFrom} to ${watch.dateTo}.` });
            }
            previousWatchCounts.current.set(watch.id, count);
            next[watch.id] = { status: count > 0 ? "open" : "closed", count, lastCheckedAt: checkedAt, providers: payload.coverage?.providers || [] };
          });
          return next;
        });
      } catch (error) {
        setWatchScanResults((current) => ({
          ...current,
          ...Object.fromEntries(group.watches.map((watch) => [watch.id, { status: "error", count: 0, lastCheckedAt: new Date().toISOString(), error: error.message || "Live watch scan unavailable" }])),
        }));
      }
    }));
  }, [watches]);

  useEffect(() => {
    scanSavedWatches();
    const interval = window.setInterval(scanSavedWatches, 5 * 60 * 1000);
    return () => window.clearInterval(interval);
  }, [scanSavedWatches]);

  useEffect(() => {
    window.localStorage.setItem("opencamp-watches", JSON.stringify(watches));
  }, [watches]);

  useEffect(() => {
    window.localStorage.setItem("opencamp-community-intel", JSON.stringify(communityIntel));
  }, [communityIntel]);

  useEffect(() => {
    const parameters = new URLSearchParams();
    if (query) parameters.set("q", query);
    if (activeFilter !== "All open") parameters.set("filter", activeFilter);
    if (sortMode !== "soonest") parameters.set("sort", sortMode);
    if (parkLevel !== "all") parameters.set("level", parkLevel);
    if (resultNights > 1) parameters.set("minNights", String(resultNights));
    if (activityFilter) parameters.set("activity", activityFilter);
    // Someone's own location is never put in a shareable address.
    if (placesIn(stateFilter).length && nearPlace(nearSlug)) {
      parameters.set("near", nearSlug);
      if (nearRadius !== DEFAULT_RADIUS) parameters.set("radius", String(nearRadius));
    }
    if (party !== 2) parameters.set("people", String(party));
    if (minimumNights > 1) parameters.set("nights", String(minimumNights));
    if (minimumSites > 1) parameters.set("sites", String(minimumSites));
    if (adjacentOnly && minimumSites > 1) parameters.set("adjacent", "1");
    if (stateFilter !== "All states") parameters.set("state", stateFilter);
    if (siteTypeFilter !== "Any site") parameters.set("siteType", siteTypeFilter);
    if (featureFilter !== "Any feature") parameters.set("feature", featureFilter);
    if (carrierFilter !== "Any carrier") parameters.set("carrier", carrierFilter);
    if (dateFromFilter) parameters.set("from", dateFromFilter);
    if (dateToFilter) parameters.set("to", dateToFilter);
    if (!exactDatesFilter && (dateFromFilter || dateToFilter)) parameters.set("exact", "0");
    if (view === VIEWS.DETAIL) parameters.set("campground", selectedCampground.id);
    if (view === VIEWS.DIRECTORY) {
      if (directoryQuery) parameters.set("directoryQuery", directoryQuery);
      if (directoryCountry !== "US") parameters.set("directoryCountry", directoryCountry);
      if (directoryState) parameters.set("directoryState", directoryState);
      if (directorySource !== "all") parameters.set("directorySource", directorySource);
      if (directoryPage > 1) parameters.set("directoryPage", String(directoryPage));
    }
    if (view === VIEWS.TRIPS && tripStopIds.length) parameters.set("stops", tripStopIds.join(","));
    const search = parameters.toString();
    const path = view === VIEWS.NEAR && areaSlug
      ? `/near/${areaSlug}`
      : viewForPath(window.location.pathname) === view ? window.location.pathname : VIEW_PATHS[view];
    window.history.replaceState(null, "", `${path}${search ? `?${search}` : ""}`);
  }, [activeFilter, activityFilter, adjacentOnly, areaSlug, carrierFilter, dateFromFilter, dateToFilter, directoryCountry, directoryPage, directoryQuery, directorySource, directoryState, exactDatesFilter, featureFilter, minimumNights, minimumSites, nearRadius, nearSlug, parkLevel, party, query, resultNights, selectedCampground.id, siteTypeFilter, sortMode, stateFilter, tripStopIds, view]);

  useEffect(() => {
    fetch("/api/status")
      .then((response) => {
        if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("Status unavailable");
        return response.json();
      })
      .then((status) => setSystemStatus({ ...(status.integrations || {}), alerts: status.alerts }))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const facilityIds = campgrounds.map((campground) => campground.id.split("-").at(-1)).join(",");
    fetch(`/api/campgrounds?ids=${encodeURIComponent(facilityIds)}`)
      .then((response) => {
        if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("Directory unavailable");
        return response.json();
      })
      .then((result) => {
        if (result.mode !== "official-metadata" || !result.facilities?.length) return;
        const officialById = new globalThis.Map(result.facilities.map((facility) => [String(facility.id), facility]));
        setDirectoryCampgrounds((current) => current.map((campground) => {
          const official = officialById.get(campground.id.split("-").at(-1));
          if (!official) return campground;
          return {
            ...campground,
            name: official.name || campground.name,
            description: official.description || campground.description,
            lat: Number(official.latitude) || campground.lat,
            lng: Number(official.longitude) || campground.lng,
            state: official.state || campground.state,
            bookingUrl: official.reservationUrl || campground.bookingUrl,
            officialMetadata: true,
            metadataUpdatedAt: official.lastUpdated || "",
          };
        }));
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timeout = window.setTimeout(() => setToast(""), 2800);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  const visibleCampgrounds = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const filtered = directoryCampgrounds.filter((campground) => {
      const queryMatch =
        !normalizedQuery ||
        [campground.name, campground.park, campground.region, campground.state]
          .join(" ")
          .toLowerCase()
          .includes(normalizedQuery);

      if (!queryMatch) return false;
      if (activeFilter === "All open") return true;
      if (activeFilter === "Just opened") return campground.justOpened;
      if (activeFilter === "Weekends") return campground.weekend;
      if (activeFilter === "Beaches") return campground.features.includes("Beach");
      if (activeFilter === "Group-ready") return campground.groupReady;
      if (activeFilter === "Forests") return campground.features.includes("Forest");
      return true;
    });

    const advancedFiltered = filtered.filter((campground) => {
      if (stateFilter !== "All states" && campground.state !== stateFilter) return false;
      if (siteTypeFilter !== "Any site" && !campground.siteTypes.some((siteType) => siteTypeFilter === "RV" ? siteType.includes("RV") : siteType === siteTypeFilter)) return false;
      if (featureFilter !== "Any feature" && !campground.features.includes(featureFilter)) return false;
      return campground.windows.some((window) => windowMatchesPreferences(window, {
        minimumNights,
        minimumSites,
        adjacentOnly,
        dateFrom: dateFromFilter,
        dateTo: dateToFilter,
        exactDates: exactDatesFilter,
      }));
    });

    return [...advancedFiltered].sort((first, second) => {
      if (sortMode === "nearest" && userLocation) return distanceMiles(userLocation, first) - distanceMiles(userLocation, second);
      return 0;
    });
  }, [activeFilter, adjacentOnly, carrierFilter, dateFromFilter, dateToFilter, directoryCampgrounds, exactDatesFilter, featureFilter, minimumNights, minimumSites, query, siteTypeFilter, sortMode, stateFilter, userLocation]);

  const openDetails = (campground) => {
    setSelectedCampground(campground);
    window.history.pushState(null, "", `${VIEW_PATHS[VIEWS.DETAIL]}?campground=${encodeURIComponent(campground.id)}`);
    setView(VIEWS.DETAIL);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const createWatch = async (campground, preferences = {}) => {
    const normalizedPreferences = typeof preferences === "string" ? { email: preferences } : preferences;
    const target = alertTarget(campground);
    const weekendsOnly = Boolean(normalizedPreferences.weekendsOnly);
    const email = normalizedPreferences.email?.trim() || "";
    const watch = {
      id: campground.id,
      name: campground.name,
      region: campground.region,
      dateFrom: normalizedPreferences.dateFrom || "",
      dateTo: normalizedPreferences.dateTo || "",
      nights: Math.min(Math.max(Number(normalizedPreferences.nights) || 1, 1), 14),
      minimumSites: Math.min(Math.max(Number(normalizedPreferences.minimumSites) || 1, 1), 20),
      adjacentOnly: Boolean(normalizedPreferences.adjacentOnly),
      siteType: normalizedPreferences.siteType || "Any site",
      weekendsOnly,
      flexible: weekendsOnly || Boolean(normalizedPreferences.flexible),
      bookingUrl: campground.bookingUrl,
      provider: target.provider,
      country: campground.country || (CANADIAN_REGIONS_FOR_WATCH.has(campground.state) ? "CA" : "US"),
      state: campground.state || "",
      targetId: target.targetId || campground.sourceId || "",
      createdAt: new Date().toISOString(),
    };

    setWatches((current) => {
      const existing = current.find((item) => item.id === campground.id);
      if (!existing) return [...current, watch];
      return current.map((item) => (item.id === campground.id ? { ...existing, ...watch, createdAt: existing.createdAt } : item));
    });

    if (isBookmarkWatch(watch)) {
      setToast(`Saved ${campground.name}. OpenCamp can't check Canadian campgrounds automatically`);
      return;
    }
    if (!email) {
      setToast(`Watching ${campground.name} in this browser`);
      return;
    }
    try {
      setToast((await requestEmailAlert(watch, email)).message);
    } catch (error) {
      setToast(`Saved in this browser. ${error.message}`);
    }
  };

  const removeWatch = (watch) => {
    setWatches((current) => current.filter((item) => item.id !== watch.id));
  };

  const saveCommunityIntel = (campgroundId, kind, entry) => {
    setCommunityIntel((current) => {
      const campgroundIntel = current[campgroundId] || { cellReports: [], tips: [] };
      return {
        ...current,
        [campgroundId]: {
          ...campgroundIntel,
          [kind]: [...(campgroundIntel[kind] || []), entry],
        },
      };
    });
    setToast(kind === "cellReports" ? "Cell report saved in this browser" : "Tip saved in this browser");
  };

  const createAreaWatch = () => {
    const criteria = {
      query: query.trim(),
      activeFilter,
      minimumNights,
      minimumSites,
      adjacentOnly,
      stateFilter,
      siteTypeFilter,
      featureFilter,
      carrierFilter,
      dateFromFilter,
      dateToFilter,
      exactDatesFilter,
    };
    const fingerprint = [criteria.query || "all", activeFilter, minimumNights, minimumSites, adjacentOnly ? "adjacent" : "any-spacing", stateFilter, siteTypeFilter, featureFilter, carrierFilter, dateFromFilter || "any-start", dateToFilter || "any-end", exactDatesFilter ? "exact" : "overlap"]
      .join("-")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    const searchParameters = new URLSearchParams();
    if (criteria.query) searchParameters.set("q", criteria.query);
    if (activeFilter !== "All open") searchParameters.set("filter", activeFilter);
    if (minimumNights > 1) searchParameters.set("nights", String(minimumNights));
    if (minimumSites > 1) searchParameters.set("sites", String(minimumSites));
    if (adjacentOnly && minimumSites > 1) searchParameters.set("adjacent", "1");
    if (stateFilter !== "All states") searchParameters.set("state", stateFilter);
    if (siteTypeFilter !== "Any site") searchParameters.set("siteType", siteTypeFilter);
    if (featureFilter !== "Any feature") searchParameters.set("feature", featureFilter);
    if (carrierFilter !== "Any carrier") searchParameters.set("carrier", carrierFilter);
    if (dateFromFilter) searchParameters.set("from", dateFromFilter);
    if (dateToFilter) searchParameters.set("to", dateToFilter);
    if (!exactDatesFilter && (dateFromFilter || dateToFilter)) searchParameters.set("exact", "0");
    const scopeName = criteria.query || (stateFilter !== "All states" ? stateFilter : activeFilter !== "All open" ? activeFilter : "All mapped parks");
    const watch = {
      id: `area-${fingerprint || "all"}`,
      kind: "area",
      name: `${scopeName} area watch`,
      region: `${visibleCampgrounds.length} matching campgrounds`,
      nights: minimumNights,
      minimumSites,
      adjacentOnly,
      siteType: siteTypeFilter,
      feature: featureFilter,
      carrier: carrierFilter,
      filterLabel: activeFilter,
      dateFrom: dateFromFilter,
      dateTo: dateToFilter,
      exactDates: exactDatesFilter,
      weekendsOnly: activeFilter === "Weekends",
      searchUrl: `${VIEW_PATHS[VIEWS.MAP]}?${searchParameters.toString()}`,
      stateFilter,
      country: DIRECTORY_PROVINCES.some(([code]) => code === stateFilter) ? "CA" : "US",
      createdAt: new Date().toISOString(),
    };
    setWatches((current) => {
      const existing = current.find((item) => item.id === watch.id);
      return existing
        ? current.map((item) => (item.id === watch.id ? { ...item, ...watch, createdAt: item.createdAt } : item))
        : [...current, watch];
    });
    setToast(`Watching ${scopeName} in this browser`);
  };

  const findNearest = (onLocated) => {
    if (!navigator.geolocation) {
      setToast("Location is not available in this browser");
      return;
    }
    setToast("Finding the nearest campgrounds…");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const location = { lat: coords.latitude, lng: coords.longitude };
        setUserLocation(location);
        setSortMode("nearest");
        setToast("Sorted by distance from you");
        if (typeof onLocated === "function") onLocated(location);
      },
      () => setToast("Location permission was not granted"),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 },
    );
  };

  const navigate = (nextView) => {
    if (nextView !== view || areaSlug) window.history.pushState(null, "", `${VIEW_PATHS[nextView]}${window.location.search}`);
    setAreaSlug("");
    setEmailLink(readEmailLink());
    setView(nextView);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const openArea = (slug) => {
    window.history.pushState(null, "", slug ? `/near/${slug}` : "/near");
    setAreaSlug(slug);
    setView(VIEWS.NEAR);
    window.scrollTo({ top: 0 });
  };

  useEffect(() => {
    if (![VIEWS.NEAR, VIEWS.EMAIL].includes(view)) document.title = "OpenCamp — Public campground openings";
  }, [view]);

  useEffect(() => {
    const onPopState = () => {
      setAreaSlug(areaSlugForPath(window.location.pathname));
      const nextView = viewForPath(window.location.pathname);
      if (nextView) setView(nextView);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const toggleTripStop = (campgroundId) => {
    setTripStopIds((current) => current.includes(campgroundId)
      ? current.filter((id) => id !== campgroundId)
      : [...current, campgroundId]);
  };

  const clearAdvancedFilters = () => {
    setActivityFilter("");
    setMinimumNights(1);
    setMinimumSites(1);
    setAdjacentOnly(false);
    setStateFilter("All states");
    setSiteTypeFilter("Any site");
    setFeatureFilter("Any feature");
    setCarrierFilter("Any carrier");
    setDateFromFilter("");
    setDateToFilter("");
    setExactDatesFilter(true);
  };

  const advancedFilterSummary = [
    minimumNights > 1 ? `${minimumNights}+ nights` : "",
    minimumSites > 1 ? `${minimumSites}+ ${adjacentOnly ? "adjacent " : ""}sites` : "",
    stateFilter !== "All states" ? stateFilter : "",
    siteTypeFilter !== "Any site" ? siteTypeFilter : "",
    featureFilter !== "Any feature" ? featureFilter : "",
    carrierFilter !== "Any carrier" ? `${carrierFilter} signal` : "",
    dateFromFilter || dateToFilter ? `${dateFromFilter || "Any start"} → ${dateToFilter || "Any end"}${exactDatesFilter ? " · exact stay" : ` · ${minimumNights}+ flexible nights${activeFilter === "Weekends" ? " · weekends" : ""}`}` : "",
  ].filter(Boolean).join(" · ");

  const plannedStay = useMemo(() => {
    const stay = stayToCheck({ dateFrom: dateFromFilter, dateTo: dateToFilter, flexible: !exactDatesFilter, weekendsOnly: activeFilter === "Weekends", nights: minimumNights });
    return { stay, party, later: beyondFeed(stay?.endDate) };
  }, [activeFilter, dateFromFilter, dateToFilter, exactDatesFilter, minimumNights, party]);

  return (
    <StayContext.Provider value={plannedStay}>
    <div className="app-shell">
      <Header view={view} navigate={navigate} watchCount={watches.length} systemStatus={systemStatus} />

      {view === VIEWS.LIST && (
        <ListView
          query={query}
          setQuery={setQuery}
          activeFilter={activeFilter}
          setActiveFilter={setActiveFilter}
          filtersVisible={filtersVisible}
          setFiltersVisible={setFiltersVisible}
          sortMode={sortMode}
          setSortMode={setSortMode}
          findNearest={findNearest}
          campgrounds={visibleCampgrounds}
          allCampgrounds={directoryCampgrounds}
          navigate={navigate}
          openDetails={openDetails}
          createWatch={createWatch}
          watches={watches}
          systemStatus={systemStatus}
          advancedFilterSummary={advancedFilterSummary}
          clearAdvancedFilters={clearAdvancedFilters}
          stateFilter={stateFilter}
          setStateFilter={setStateFilter}
          dateFromFilter={dateFromFilter}
          setDateFromFilter={setDateFromFilter}
          dateToFilter={dateToFilter}
          setDateToFilter={setDateToFilter}
          minimumSites={minimumSites}
          setMinimumSites={setMinimumSites}
          minimumNights={minimumNights}
          setMinimumNights={setMinimumNights}
          exactDatesFilter={exactDatesFilter}
          setExactDatesFilter={setExactDatesFilter}
          siteTypeFilter={siteTypeFilter}
          setSiteTypeFilter={setSiteTypeFilter}
          userLocation={userLocation}
          parkLevel={parkLevel}
          setParkLevel={setParkLevel}
          resultNights={resultNights}
          setResultNights={setResultNights}
          activityFilter={activityFilter}
          setActivityFilter={setActivityFilter}
          feedOn={Boolean(systemStatus.canadianFeed)}
          near={{ slug: nearSlug, setSlug: setNearSlug, radius: nearRadius, setRadius: setNearRadius, party, setParty, locateMe: () => findNearest(() => setNearSlug("me")) }}
        />
      )}

      {view === VIEWS.MAP && (
        <MapView
          campgrounds={visibleCampgrounds}
          query={query}
          setQuery={setQuery}
          activeFilter={activeFilter}
          setActiveFilter={setActiveFilter}
          filtersVisible={filtersVisible}
          setFiltersVisible={setFiltersVisible}
          openDetails={openDetails}
          createWatch={createWatch}
          createAreaWatch={createAreaWatch}
          minimumNights={minimumNights}
          setMinimumNights={setMinimumNights}
          minimumSites={minimumSites}
          setMinimumSites={setMinimumSites}
          adjacentOnly={adjacentOnly}
          setAdjacentOnly={setAdjacentOnly}
          stateFilter={stateFilter}
          setStateFilter={setStateFilter}
          siteTypeFilter={siteTypeFilter}
          setSiteTypeFilter={setSiteTypeFilter}
          featureFilter={featureFilter}
          setFeatureFilter={setFeatureFilter}
          carrierFilter={carrierFilter}
          setCarrierFilter={setCarrierFilter}
          dateFromFilter={dateFromFilter}
          setDateFromFilter={setDateFromFilter}
          dateToFilter={dateToFilter}
          setDateToFilter={setDateToFilter}
          exactDatesFilter={exactDatesFilter}
          setExactDatesFilter={setExactDatesFilter}
          allCampgrounds={directoryCampgrounds}
          userLocation={userLocation}
          findNearest={findNearest}
          parkLevel={parkLevel}
          setParkLevel={setParkLevel}
          resultNights={resultNights}
          setResultNights={setResultNights}
          activityFilter={activityFilter}
          setActivityFilter={setActivityFilter}
          feedOn={Boolean(systemStatus.canadianFeed)}
          near={{ slug: nearSlug, setSlug: setNearSlug, radius: nearRadius, setRadius: setNearRadius, party, setParty, locateMe: () => findNearest(() => setNearSlug("me")) }}
        />
      )}

      {view === VIEWS.DETAIL && (
        <DetailView
          key={selectedCampground.id}
          alerts={systemStatus.alerts}
          campground={selectedCampground}
          allCampgrounds={directoryCampgrounds}
          navigate={navigate}
          openDetails={openDetails}
          createWatch={createWatch}
          watch={watches.find((watch) => watch.id === selectedCampground.id)}
          communityIntel={communityIntel[selectedCampground.id] || { cellReports: [], tips: [] }}
          saveCommunityIntel={saveCommunityIntel}
        />
      )}

      {view === VIEWS.DIRECTORY && (
        <DirectoryView
          query={directoryQuery}
          setQuery={setDirectoryQuery}
          country={directoryCountry}
          setCountry={setDirectoryCountry}
          state={directoryState}
          setState={setDirectoryState}
          source={directorySource}
          setSource={setDirectorySource}
          page={directoryPage}
          setPage={setDirectoryPage}
          canadaFallback={canadaDirectoryFallback}
          officialConnected={systemStatus.ridb}
          openDetails={openDetails}
        />
      )}

      {view === VIEWS.ALERTS && (
        <AlertsView watches={watches} removeWatch={removeWatch} navigate={navigate} systemStatus={systemStatus} setToast={setToast} watchScanResults={watchScanResults} scanWatchesNow={scanSavedWatches} />
      )}

      {view === VIEWS.NEAR && (
        <AreaView
          slug={areaSlug}
          openArea={openArea}
          createWatch={createWatch}
          watches={watches}
          feedOn={Boolean(systemStatus.canadianFeed)}
          searchRegion={(region) => { setStateFilter(region); navigate(VIEWS.LIST); }}
          searchNear={(slug) => { setStateFilter(nearPlace(slug).provinces[0]); setNearSlug(slug); navigate(VIEWS.LIST); }}
        />
      )}

      {view === VIEWS.EMAIL && <EmailAlertsView link={emailLink} alerts={systemStatus.alerts} />}

      {view === VIEWS.GUIDES && <GuidesView navigate={navigate} />}

      {view === VIEWS.TRIPS && (
        <TripsView
          campgrounds={directoryCampgrounds}
          tripStopIds={tripStopIds}
          setTripStopIds={setTripStopIds}
          toggleTripStop={toggleTripStop}
          setToast={setToast}
        />
      )}

      {view !== VIEWS.MAP && <SiteFooter navigate={navigate} feedOn={Boolean(systemStatus.canadianFeed)} />}

      {toast && (
        <div className="toast" role="status">
          <Check size={17} /> {toast}
        </div>
      )}
    </div>
    </StayContext.Provider>
  );
}

function SiteFooter({ navigate, feedOn }) {
  return (
    <footer className="site-footer">
      <div>
        <strong><TentTree size={16} /> OpenCamp</strong>
        <p>An independent, zero-cost hobby project for finding public campground openings. Not affiliated with any park agency or booking system.</p>
      </div>
      <nav aria-label="Footer navigation">
        <ul>
          {[
            [VIEWS.MAP, "Map"],
            [VIEWS.LIST, "Open campgrounds"],
            [VIEWS.NEAR, "Camping by area"],
            [VIEWS.DIRECTORY, "Directory"],
            [VIEWS.ALERTS, "Watches"],
            [VIEWS.EMAIL, "Email alerts"],
            [VIEWS.GUIDES, "Guides"],
            [VIEWS.TRIPS, "Trips"],
          ].map(([target, label]) => (
            <li key={target}>
              <a
                href={VIEW_PATHS[target]}
                onClick={(event) => { event.preventDefault(); navigate(target); }}
              >
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <p className="site-footer-sources">
        U.S. availability is checked read-only against government reservation systems for the stay you select. Canadian campgrounds and state parks in Washington, Wisconsin, Michigan and Maryland link to their official sites, because OpenCamp can't check them.{feedOn && " Some openings for those places come from CampSage and are a few hours old. That search sends CampSage a location rounded to about 11 km, never your exact position."} Whatever the source, always confirm on the official booking page. Campground places come from
        {" "}<a href="https://ridb.recreation.gov/" target="_blank" rel="noreferrer">Recreation.gov RIDB</a>,
        {" "}<a href="https://open.canada.ca/" target="_blank" rel="noreferrer">Parks Canada open data</a>,
        {" "}<a href="https://bcparks.ca/" target="_blank" rel="noreferrer">BC Parks</a>,
        {" "}<a href="https://data.novascotia.ca/d/c6mf-qy4u" target="_blank" rel="noreferrer">Nova Scotia</a>,
        {" "}<a href="https://www.donneesquebec.ca/recherche/dataset/sit-quebec-campings" target="_blank" rel="noreferrer">Ministère du Tourisme du Québec</a> (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>, shortened, saved December 29, 2026),
        {" "}<a href="https://geo.wa.gov/" target="_blank" rel="noreferrer">Washington State Parks</a> and the
        {" "}<a href="https://gis-michigan.opendata.arcgis.com/" target="_blank" rel="noreferrer">Michigan DNR</a>. Other Canadian campgrounds are © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>, <a href="https://overturemaps.org/" target="_blank" rel="noreferrer">Overture Maps Foundation</a>, release 2026-12-16.0, under the <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noreferrer">ODbL</a>; that list is partial. The map is © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors. Forecasts by
        {" "}<a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a>. Watches, cell reports and tips stay in this browser. If you ask for an email alert, OpenCamp keeps your address and that alert until two days after your stay, or until you remove it.
      </p>
    </footer>
  );
}

function Header({ view, navigate, watchCount, systemStatus }) {
  return (
    <header className="topbar">
      <button className="brand" onClick={() => navigate(VIEWS.LIST)} aria-label="OpenCamp home">
        <TentTree size={25} strokeWidth={1.7} />
        <span>Open<span>Camp</span></span>
      </button>
      <nav className="topnav" aria-label="Main navigation">
        <button className={view === VIEWS.MAP ? "active" : ""} onClick={() => navigate(VIEWS.MAP)}>
          <Map size={16} /> Map
        </button>
        <button className={view === VIEWS.LIST ? "active" : ""} onClick={() => navigate(VIEWS.LIST)}>
          <Trees size={16} /> List
        </button>
        <button className={view === VIEWS.DIRECTORY ? "active" : ""} onClick={() => navigate(VIEWS.DIRECTORY)}>
          <Search size={16} /> Directory
        </button>
        <button className={view === VIEWS.NEAR ? "active" : ""} onClick={() => navigate(VIEWS.NEAR)}>
          <MapPin size={16} /> Areas
        </button>
        <button className={view === VIEWS.ALERTS ? "active" : ""} onClick={() => navigate(VIEWS.ALERTS)}>
          <Bell size={16} /> Watches {watchCount > 0 && <span className="count-badge">{watchCount}</span>}
        </button>
        <button className={view === VIEWS.GUIDES ? "active" : ""} onClick={() => navigate(VIEWS.GUIDES)}>
          <BookOpen size={16} /> Guides
        </button>
        <button className={view === VIEWS.TRIPS ? "active" : ""} onClick={() => navigate(VIEWS.TRIPS)}>
          <Route size={16} /> Trips
        </button>
        <span className="updated-dot"><i /> {systemStatus.ridb ? "U.S. booking systems connected" : "Government directory connected"}</span>
      </nav>
    </header>
  );
}

function ListView({
  query,
  setQuery,
  activeFilter,
  setActiveFilter,
  navigate,
  openDetails,
  allCampgrounds,
  createWatch,
  watches,
  stateFilter,
  setStateFilter,
  dateFromFilter,
  setDateFromFilter,
  dateToFilter,
  setDateToFilter,
  minimumSites,
  setMinimumSites,
  minimumNights,
  setMinimumNights,
  exactDatesFilter,
  setExactDatesFilter,
  siteTypeFilter,
  setSiteTypeFilter,
  sortMode,
  setSortMode,
  userLocation,
  findNearest,
  parkLevel,
  setParkLevel,
  resultNights,
  setResultNights,
  activityFilter,
  setActivityFilter,
  near,
  feedOn,
}) {
  const activity = useActivityFilter(activityFilter, stateFilter, usStateCodesForActivity.has(stateFilter));
  const [liveResults, setLiveResults] = useState([]);
  const [observations, setObservations] = useState([]);
  const [placeRecords, setPlaceRecords] = useState([]);
  const [showFullCampgrounds, setShowFullCampgrounds] = useState(false);
  const [status, setStatus] = useState("idle");
  const [coverage, setCoverage] = useState({ providers: [], eligible: 0, scanned: 0, matches: 0 });
  const [warnings, setWarnings] = useState([]);
  const [fetchedAt, setFetchedAt] = useState("");
  const dateBounds = useMemo(() => planningDateBounds(), []);
  const usStateCodes = useMemo(() => new Set(DIRECTORY_STATES.slice(1).map(([code]) => code)), []);
  const datesReady = Boolean(dateFromFilter && dateToFilter);
  const canadian = CANADIAN_PROVINCES.has(stateFilter);
  const scanReady = datesReady && usStateCodes.has(stateFilter);
  // State parks here get the same place search and official links as Canada. Federal ones are still scanned.
  const stateParks = hasStateChecks(stateFilter);
  const nearPoint = canadian || stateParks ? searchPoint(near.slug, stateFilter, userLocation) : null;
  const { later } = useContext(StayContext);
  const nearbySearch = useNearbyOpenings({ enabled: feedOn && !later, point: nearPoint, radius: near.radius, dateFrom: dateFromFilter, dateTo: dateToFilter, flexible: !exactDatesFilter || activeFilter === "Weekends", minimumNights, weekendsOnly: activeFilter === "Weekends" });
  const nearbyResults = useNearbyResults(nearbySearch.payload, { query, parkLevel, resultNights, sortMode, userLocation, point: nearPoint, liveFederal: stateParks });
  const unapplied = canadian || stateParks ? [...filtersNotApplied({ siteType: siteTypeFilter, minimumSites, activeFilter, sortMode }), ...(resultNights > 1 ? ["minimum nights"] : [])] : [];

  useEffect(() => {
    const controller = new AbortController();
    if (!scanReady) {
      setLiveResults([]);
      setObservations([]);
      setStatus("idle");
      setWarnings([]);
      return () => controller.abort();
    }
    const parameters = new URLSearchParams({
      country: "US",
      startDate: dateFromFilter,
      endDate: dateToFilter,
      minimumSites: String(minimumSites),
      searchMode: exactDatesFilter && activeFilter !== "Weekends" ? "exact" : "flexible",
    });
    if (!exactDatesFilter || activeFilter === "Weekends") parameters.set("minimumNights", String(minimumNights));
    if (activeFilter === "Weekends") parameters.set("weekendsOnly", "1");
    if (siteTypeFilter !== "Any site") parameters.set("siteType", siteTypeFilter);
    parameters.set("region", stateFilter);
    const historyScope = [...parameters.entries()].sort(([first], [second]) => first.localeCompare(second)).map(([key, value]) => `${key}=${value}`).join("&");
    const withHistory = (payload) => reconcileAvailabilityHistory(payload, historyScope);
    setStatus("loading");
    setWarnings([]);
    fetchLiveAvailabilityPages(parameters, {
      signal: controller.signal,
      onPage: (payload) => {
        if (controller.signal.aborted) return;
        payload = withHistory(payload);
        setLiveResults(payload.facilities || []);
        setObservations(payload.observations || []);
        setCoverage(payload.coverage || { providers: [], eligible: 0, scanned: 0, matches: 0 });
        setWarnings(payload.warnings || []);
        setFetchedAt(payload.fetchedAt || new Date().toISOString());
      },
    })
      .then((payload) => {
        if (controller.signal.aborted) return;
        payload = withHistory(payload);
        setLiveResults(payload.facilities || []);
        setObservations(payload.observations || []);
        setCoverage(payload.coverage || { providers: [], eligible: 0, scanned: 0, matches: 0 });
        setWarnings(payload.warnings || []);
        setFetchedAt(payload.fetchedAt || new Date().toISOString());
        // Nothing was reached, which is not the same as nothing being open.
        setStatus(!payload.coverage?.scanned && payload.warnings?.length ? "error" : "ready");
      })
      .catch((error) => {
        if (controller.signal.aborted || error.name === "AbortError") return;
        setStatus("error");
        setWarnings([error.message || "Government reservation scan unavailable"]);
      });
    return () => controller.abort();
  }, [activeFilter, dateFromFilter, dateToFilter, exactDatesFilter, minimumNights, minimumSites, scanReady, siteTypeFilter, stateFilter]);

  // Before a stay is chosen there is nothing live to report, so the page shows the
  // government campground index instead: places only, availability explicitly unknown.
  useEffect(() => {
    const controller = new AbortController();
    if (scanReady && status !== "error") return () => controller.abort();
    const isAllRegions = stateFilter === "All states";
    const parameters = new URLSearchParams({ country: isAllRegions ? "all" : usStateCodes.has(stateFilter) ? "US" : "CA" });
    if (!isAllRegions) parameters.set("region", stateFilter);
    const collected = new globalThis.Map();
    const load = (url) => fetch(url, { signal: controller.signal })
      .then((response) => {
        if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("Campground index unavailable");
        return response.json();
      })
      .then((payload) => {
        if (controller.signal.aborted) return;
        const records = (payload.facilities || []).map((record) => ({
          id: `place-${record.source || "directory"}-${record.id}`,
          name: record.name,
          park: record.parent || record.organization || "Public recreation facility",
          state: record.state || record.province || "",
          source: record.source || "federal",
          organization: record.organization || "",
          curated: Boolean(record.curatedFallback),
          mapped: Boolean(record.communityMaintained),
          latitude: record.latitude,
          longitude: record.longitude,
          bookingUrl: record.officialUrl || record.reservationUrl || record.sourceUrl || "",
        })).filter((record) => record.name);
        records.forEach((record) => collected.set(record.id, record));
        if (collected.size) setPlaceRecords([...collected.values()]);
      })
      .catch(() => undefined);
    load(`/api/map-campgrounds?${parameters.toString()}`);
    // The official index covers Parks Canada and BC Parks. The rest come from each province's own list and OpenStreetMap.
    if (CANADIAN_PROVINCES.has(stateFilter)) load(`/api/canada-campgrounds?source=${stateFilter === "BC" ? "other" : "provincial"}&province=${stateFilter}&limit=1500`);
    return () => controller.abort();
  }, [scanReady, stateFilter, status, usStateCodes]);

  const places = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    if (canadian) {
      const loaded = placeRecords.filter((record) => record.state === stateFilter);
      const source = loaded.length ? loaded : canadaDirectoryFallback.filter((record) => record.province === stateFilter).map((record) => ({ ...record, park: record.parent, state: record.province, curated: record.source !== "federal", source: record.source === "federal" ? "canada-federal" : record.source, bookingUrl: record.officialUrl }));
      return source
        .filter((record) => !normalizedQuery || [record.name, record.park, record.organization].join(" ").toLocaleLowerCase().includes(normalizedQuery))
        .filter((record) => matchesParkLevel(record, parkLevel) && activity.match(record) !== "no")
        .map((record) => ({ ...record, distance: nearPoint ? distanceFrom(nearPoint, record) : null }))
        // A place with no coordinates stays, after the ones known to be near.
        .filter((record) => !nearPoint || record.distance === null || record.distance <= near.radius)
        .sort((first, second) => (nearPoint ? (first.distance ?? 1e6) - (second.distance ?? 1e6) : 0) || first.name.localeCompare(second.name));
    }
    const source = placeRecords.length ? placeRecords : (allCampgrounds || []).map((campground) => ({
      id: campground.id,
      name: campground.name,
      park: campground.park,
      state: campground.state,
      source: "federal",
      bookingUrl: campground.bookingUrl,
      detail: campground,
    }));
    return source
      .filter((record) => !normalizedQuery || [record.name, record.park, record.state].join(" ").toLocaleLowerCase().includes(normalizedQuery))
      .filter((record) => stateFilter === "All states" || !record.state || record.state === stateFilter)
      .filter((record) => matchesParkLevel(record, parkLevel))
      .filter((record) => activity.match(record) !== "no");
  }, [activity.match, allCampgrounds, canadian, near.radius, nearPoint?.lat, nearPoint?.lng, parkLevel, placeRecords, query, stateFilter]);

  const results = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    const filtered = liveResults.filter((campground) => {
      if (normalizedQuery && ![campground.name, campground.park, campground.state, campground.providerLabel].join(" ").toLocaleLowerCase().includes(normalizedQuery)) return false;
      if (!matchesParkLevel(campground, parkLevel)) return false;
      if (!matchesNights(campground, resultNights)) return false;
      if (activity.match(campground) === "no") return false;
      if (activeFilter === "Just opened") return campground.justOpened;
      if (activeFilter === "Group-ready") return campground.availableSiteCount >= 2;
      return true;
    });
    return sortLiveFacilities(filtered, sortMode, userLocation);
  }, [activeFilter, activity.match, liveResults, parkLevel, query, resultNights, sortMode, userLocation]);

  const fullResults = useMemo(
    () => fullCampgrounds({ facilities: liveResults, observations }, { minimumSites, query, parkLevel }).filter((record) => activity.match(record) !== "no"),
    [activity.match, liveResults, minimumSites, observations, parkLevel, query],
  );

  const checkedTime = fetchedAt ? new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(fetchedAt)) : "";

  return (
    <>
      <section className="live-list-header">
        <div>
          <p className="eyebrow"><span /> {canadian ? "Official booking searches" : "Live government availability"}</p>
          <h1>{canadian ? "Check Canadian campgrounds" : "Campgrounds open for your stay"}</h1>
          <p>{canadian ? "Choose a place, dates and party size. Canadian booking systems don't allow automated checks, so each button opens the park's own search with as much filled in as the site allows." : "Select a state or province and dates. OpenCamp checks U.S. government booking systems directly. For Canada, it opens the official search for your stay."}</p>
        </div>
        <button className="button secondary" onClick={() => navigate(VIEWS.MAP)}><Map /> Map view</button>
      </section>

      <section className="live-list-controls" aria-label="Live availability filters">
        <div className="live-filter-row" aria-label="Live result type">
          {["All open", "Just opened", "Weekends", "Group-ready"].map((filter) => <button key={filter} className={activeFilter === filter ? "active" : ""} onClick={() => {
            setActiveFilter(filter);
            if (filter === "Weekends") setExactDatesFilter(false);
          }}>{filter}</button>)}
        </div>
        <label className="search-field"><Search size={17} /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search results" />{query && <button onClick={() => setQuery("")} aria-label="Clear search"><X size={15} /></button>}</label>
        <label>Sort results<select value={sortMode} onChange={(event) => {
          const nextSort = event.target.value;
          setSortMode(nextSort);
          if (nextSort === "nearest" && !userLocation) findNearest();
        }}>{LIVE_SORT_MODES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>State / province
          <select value={stateFilter} onChange={(event) => setStateFilter(event.target.value)}>
            <option>All states</option>
            <optgroup label="United States">{DIRECTORY_STATES.slice(1).map(([code, label]) => <option key={`list-US-${code}`} value={code}>{label}</option>)}</optgroup>
            <optgroup label="Canada">{DIRECTORY_PROVINCES.slice(1).map(([code, label]) => <option key={`list-CA-${code}`} value={code}>{label}</option>)}</optgroup>
          </select>
        </label>
        <label>Search mode<select value={exactDatesFilter ? "exact" : "flexible"} onChange={(event) => setExactDatesFilter(event.target.value === "exact")}><option value="exact">Exact stay</option><option value="flexible">Flexible window</option></select></label>
        <label>{exactDatesFilter ? "Arrival" : "Window start"}<input type="date" min={dateBounds.min} max={dateBounds.max} value={dateFromFilter} onChange={(event) => {
          const value = event.target.value;
          setDateFromFilter(value);
          if (dateToFilter && value > dateToFilter) setDateToFilter(value);
        }} /></label>
        <label>{exactDatesFilter ? "Departure" : "Window end"}<input type="date" min={dateFromFilter || dateBounds.min} max={dateBounds.max} value={dateToFilter} onChange={(event) => setDateToFilter(event.target.value)} /></label>
        {!exactDatesFilter && <label>Stay length<select value={minimumNights} onChange={(event) => setMinimumNights(Number(event.target.value))}>{[1, 2, 3, 4, 5, 7].map((count) => <option key={count} value={count}>{count}+ {count === 1 ? "night" : "nights"}</option>)}</select></label>}
        <label>Site type<select value={siteTypeFilter} onChange={(event) => setSiteTypeFilter(event.target.value)}><option>Any site</option><option>Tent</option><option>RV</option><option>Electric</option><option>Group</option><option>Cabin / Yurt</option></select></label>
        <label>Group size<select value={minimumSites} onChange={(event) => setMinimumSites(Number(event.target.value))}>{[1, 2, 3, 4, 6].map((count) => <option key={count} value={count}>{count === 1 ? "Any group" : `${count}+ sites`}</option>)}</select></label>
        <label>Park system<select value={parkLevel} onChange={(event) => setParkLevel(event.target.value)}>{PARK_LEVELS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <ActivitySelect value={activityFilter} onChange={setActivityFilter} />
        {(canadian || stateParks) && <NearbyPicker province={stateFilter} place={near.slug} setPlace={near.setSlug} radius={near.radius} setRadius={near.setRadius} party={near.party} setParty={near.setParty} locateMe={near.locateMe} />}
        <div className="live-nights-row" role="group" aria-label="Minimum nights in a single opening">
          <span>Nights</span>
          {[0, 2, 3, 4].map((count) => <button key={count} className={resultNights === count ? "active" : ""} onClick={() => setResultNights(count)}>{count === 0 ? "Any" : `${count}+`}</button>)}
          <button className={`locate ${sortMode === "nearest" ? "active" : ""}`} onClick={() => findNearest()}><LocateFixed size={14} /> Find me</button>
        </div>
        {activity.status !== "off" && <p className="activity-note" role="status">{activityNote(activityFilter, activity.status, (canadian ? places : scanReady ? results : places).filter((record) => activity.match(record) === "unknown").length)}</p>}
      </section>

      <main className="results-layout live-results-layout">
        <section className="result-list" aria-label="Open campgrounds">
          <div className="result-heading">
            <div>
              <p className="section-kicker">{canadian ? "Places, not live openings" : status === "ready" ? `${coverage.providers.join(" + ")} · checked${checkedTime ? ` at ${checkedTime}` : ""}` : "Government reservation systems"}</p>
              <h2>{canadian ? nearPoint ? `Campgrounds near ${nearPoint.name}` : "Campgrounds to check" : status === "loading" ? "Scanning campgrounds…" : "Open campgrounds"}</h2>
            </div>
            <span>{canadian ? `${places.length} ${places.length === 1 ? "place" : "places"}` : status === "ready" ? `${results.length} open · ${coverage.scanned} checked` : status === "loading" ? "Live scan running" : scanReady ? "Not checked" : datesReady ? "Choose a state" : "Choose dates"}</span>
          </div>
          {stateParks && <h3 className="state-parks-heading">State parks: check these yourself</h3>}
          {stateParks && <p className="area-note">OpenCamp can't check these systems, so {scanReady ? "the live results further down cover federal campgrounds only" : "live results will cover federal campgrounds only"}.{nearPoint || !LISTED_STATES.has(stateFilter) ? "" : " Choose a place under Search near to see the state parks around it."}</p>}
          {(canadian || stateParks) && <RegionChecks region={stateFilter} />}
          {(canadian || stateParks) && feedOn && nearPoint && (
            <section className="seen-earlier" aria-label="Openings seen earlier">
              <h3>Openings seen earlier near {nearPoint.name}{nearbySearch.status === "ready" ? ` (${nearbyResults.open.length})` : ""}</h3>
              <NearbyResults province={stateFilter} later={later} liveFederal={stateParks} point={nearPoint} search={nearbySearch} results={nearbyResults} dateFrom={dateFromFilter} dateTo={dateToFilter} filters={{ siteType: siteTypeFilter, minimumSites, activeFilter, sortMode }} setPlace={near.setSlug} locateMe={near.locateMe} />
              {canadian ? <h3>All campgrounds near {nearPoint.name}</h3> : nearbySearch.payload && <div className="nearby-limits"><NearbySource payload={nearbySearch.payload} /></div>}
            </section>
          )}
          {stateParks && nearPoint && <StateParkPlaces region={stateFilter} point={nearPoint} radius={near.radius} query={query} parkLevel={parkLevel} matchActivity={activity.match} unapplied={unapplied} />}
          {stateParks && <h3 className="state-parks-heading">Federal campgrounds</h3>}
          {canadian && !nearPoint && <PlaceChoices province={stateFilter} setPlace={near.setSlug} locateMe={near.locateMe} />}
          {canadian && unapplied.length > 0 && <p className="nearby-warning">Not applied to these places: {unapplied.join(", ")}. Set {unapplied.length === 1 ? "it" : "them"} on the official site.</p>}
          {canadian && places.some((place) => place.curated) && !placeRecords.some((place) => place.mapped && place.state === stateFilter) && <p className="area-note">This list is partial. It includes only a few provincial or territorial campgrounds, so use the official sites above for the others.</p>}
          {canadian && places.some((place) => place.mapped) && <p className="area-note">This list is partial. Some places were mapped by OpenStreetMap volunteers and can be out of date or missing, so confirm with the operator.</p>}
          {canadian && nearPoint && !places.length && <p className="area-note">No campgrounds in the directory within {near.radius} miles match. Try a longer distance, or use the booking sites above.</p>}
          {!scanReady || status === "error" ? (
            <>
              {status === "error" && scanReady && <div className="empty-state compact" role="alert"><CircleHelp size={28} /><h3>The live scan could not finish</h3><p>{explainScanWarning(warnings.find((warning) => /returned 429/.test(warning)) || warnings[0])} These are the campgrounds you can check on their official pages.</p></div>}
              {!canadian && !scanReady && <div className="empty-state compact"><CalendarDays size={28} /><h3>{datesReady ? "Choose a state or province" : "Choose arrival and departure dates"}</h3><p>The result list will then contain only campgrounds with a reservable site for the whole stay. Until then, these are the places OpenCamp can check.</p></div>}
              <div className="place-list">
                {places.slice(0, 60).map((place) => (
                  <article className="camp-card place-card" key={place.id}>
                    <div>
                      <h3>{place.name}</h3>
                      <p>{[place.park, canadian && nearPoint ? Number.isFinite(place.distance) ? `about ${Math.max(1, Math.round(place.distance))} mi away` : "distance not known" : place.state].filter(Boolean).join(" · ")}</p>
                      <span className="place-unknown"><CircleHelp size={12} /> {canadian || datesReady ? "Availability unknown" : "Availability unknown until you pick dates"}</span>
                    </div>
                    <span className="state-chip">{place.state || "US"}</span>
                    <div className="place-actions">
                      {place.detail && <button onClick={() => openDetails(place.detail)}>Details <ChevronRight size={13} /></button>}
                      <OfficialCheck record={place} />
                      {place.bookingUrl && officialCheck(place)?.url !== place.bookingUrl && <a href={place.bookingUrl} target="_blank" rel="noreferrer">{["provincial", "other"].includes(place.source) ? "Website" : "Official page"} <ExternalLink size={12} /></a>}
                      {!CANADIAN_PROVINCES.has(place.state) && <button
                        className="place-watch"
                        onClick={() => createWatch({ ...place, region: place.state }, { siteType: siteTypeFilter, minimumSites })}
                        disabled={watches.some((watch) => watch.id === place.id)}
                      >
                        {watches.some((watch) => watch.id === place.id) ? <><Check size={13} /> Watching</> : <><Bell size={13} /> Watch</>}
                      </button>}
                    </div>
                  </article>
                ))}
              </div>
              {places.length > 60 && <p className="area-note">Showing 60 of {places.length.toLocaleString()}. {canadian ? "Choose a place or a shorter distance" : "Search by name"} to narrow the list.</p>}
            </>
          ) : status === "loading" && results.length === 0 ? (
            <div className="empty-state"><Clock3 size={32} /><h3>Checking live inventory</h3><p>This can take a little while because each government campground is checked directly.</p></div>
          ) : results.length === 0 ? (
            <div className="empty-state">
              <Search size={32} />
              <h3>No reservable campgrounds found</h3>
              <p>{coverage.scanned ? `${coverage.scanned} government campgrounds were checked for the full stay.` : "No connected government provider returned results for this region."}</p>
              <button className="button primary" onClick={() => setQuery("")}>Clear search</button>
            </div>
          ) : (
            results.map((campground) => (
              <LiveCampgroundCard
                key={campground.id}
                campground={campground}
                createWatch={createWatch}
                isWatched={watches.some((watch) => watch.id === campground.id)}
                dateFrom={dateFromFilter}
                dateTo={dateToFilter}
                minimumSites={minimumSites}
                minimumNights={minimumNights}
                weekendsOnly={activeFilter === "Weekends"}
                siteType={siteTypeFilter}
                userLocation={userLocation}
                resultNights={resultNights}
              />
            ))
          )}

          {status === "ready" && fullResults.length > 0 && (
            <section className="full-campgrounds" aria-label="Campgrounds checked and full">
              <button className="full-campgrounds-toggle" onClick={() => setShowFullCampgrounds((visible) => !visible)} aria-expanded={showFullCampgrounds}>
                <Bell size={15} />
                <span><strong>{fullResults.length.toLocaleString()} checked and full for this stay</strong><small>Watch one and OpenCamp rechecks it every five minutes while this page is open</small></span>
                <ChevronRight className={showFullCampgrounds ? "open" : ""} />
              </button>
              {showFullCampgrounds && (
                <div className="full-campground-list">
                  {fullResults.slice(0, 60).map((observation) => (
                    <article key={observation.id}>
                      <div>
                        <strong>{observation.name}</strong>
                        <small>{[observation.park, observation.state].filter(Boolean).join(" · ")}</small>
                        <small className="full-campground-status">{fullCampgroundLabel(observation, minimumSites)}{checkedTime ? ` at ${checkedTime}` : ""}</small>
                      </div>
                      <a href={observation.bookingUrl || observation.officialUrl} target="_blank" rel="noreferrer">Official page <ExternalLink size={12} /></a>
                      <button
                        onClick={() => createWatch({ ...observation, region: observation.state, sourceId: observation.targetId }, {
                          dateFrom: dateFromFilter, dateTo: dateToFilter, nights: minimumNights, minimumSites, weekendsOnly: activeFilter === "Weekends", flexible: !exactDatesFilter, siteType: siteTypeFilter,
                        })}
                        disabled={watches.some((watch) => watch.id === observation.id)}
                      >
                        {watches.some((watch) => watch.id === observation.id) ? <><Check size={14} /> Watching</> : <><Bell size={14} /> Watch</>}
                      </button>
                    </article>
                  ))}
                  {fullResults.length > 60 && <p className="full-campground-note">Showing the first 60 of {fullResults.length.toLocaleString()} full campgrounds. Narrow the search to see the rest.</p>}
                </div>
              )}
            </section>
          )}
        </section>
        {canadian ? (
          <aside className="live-coverage-card nearby-source">
            <Radio />
            <h3>How this works in Canada</h3>
            <p>OpenCamp can't check these campgrounds itself. The operator's site has the answer.</p>
            {nearbySearch.payload && <NearbySource payload={nearbySearch.payload} />}
          </aside>
        ) : <aside className="live-coverage-card">
          <Radio />
          <h3>Live coverage</h3>
          <strong>{coverage.scanned.toLocaleString()}</strong><span>government campgrounds checked</span>
          <strong>{coverage.matches.toLocaleString()}</strong><span>campgrounds with enough sites</span>
          {warnings.length > 0 && [...new Set(warnings.map(explainScanWarning))].slice(0, 3).map((text) => <p key={text}>{text}</p>)}
        </aside>}
      </main>
    </>
  );
}

function LiveCampgroundCard({ campground, createWatch, isWatched, dateFrom, dateTo, minimumSites, minimumNights, weekendsOnly, siteType, userLocation, resultNights }) {
  const [allWindowsShown, setAllWindowsShown] = useState(false);
  const matchingOpenings = openingsForNights(campground, resultNights);
  const fallbackOpening = {
    startDate: dateFrom,
    endDate: dateTo,
    availableSiteCount: campground.availableSiteCount,
    availableSiteIds: campground.availableSiteIds || [],
    availableSiteLabels: campground.availableSiteLabels || [],
  };
  const everyOpening = matchingOpenings.length ? matchingOpenings : [fallbackOpening];
  const openings = allWindowsShown ? everyOpening : everyOpening.slice(0, 3);
  const hiddenWindowCount = everyOpening.length - openings.length;
  const primaryOpening = matchingOpenings.find((opening) => opening.availableSiteCount === campground.availableSiteCount) || everyOpening[0];
  const distance = distanceFrom(userLocation, campground);
  return (
    <article className="camp-card live-camp-card">
      <div className="camp-card-header">
        <span className="live-camp-icon"><TentTree /></span>
        <div>
          <a className="camp-title" href={campground.bookingUrl} target="_blank" rel="noreferrer">{campground.name}</a>
          <p>{campground.park} · {campground.state}{distance !== null && Number.isFinite(distance) ? ` · ${Math.round(distance).toLocaleString()} mi away` : ""}</p>
          <div className="live-provider"><span /> {campground.providerLabel} · checked live</div>
          {campground.justOpened && <div className="live-provider just-opened"><Clock3 /> Newly detected {new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(campground.openedAt))}</div>}
        </div>
        <span className="state-chip">{campground.state}</span>
      </div>
      <div className="window-list">
        {openings.map((opening) => <div className="window-row" key={`${opening.startDate}-${opening.endDate}`}>
          <div><strong>{opening.startDate} – {opening.endDate}</strong><span>{opening.nights ? `${opening.nights}-night opening` : "Full stay available"}</span><small>{describeOpeningSites(opening) || "Official inventory"}</small></div>
          <b className={opening.availableSiteCount > 3 ? "many" : "few"}>{opening.availableSiteCount} {opening.availableSiteCount === 1 ? "site" : "sites"}</b>
        </div>)}
        {(hiddenWindowCount > 0 || allWindowsShown) && everyOpening.length > 3 && (
          <button className="window-more" onClick={() => setAllWindowsShown((shown) => !shown)}>
            {allWindowsShown ? "Show fewer dates" : `+${hiddenWindowCount} more ${hiddenWindowCount === 1 ? "date" : "dates"} this provider returned`}
          </button>
        )}
      </div>
      <div className="camp-card-actions">
        <a className="button primary small" href={campground.bookingUrl} target="_blank" rel="noreferrer">Book these dates <ExternalLink /></a>
        <button className="button secondary small" onClick={() => createWatch({ ...campground, region: campground.state }, { dateFrom: primaryOpening?.startDate || dateFrom, dateTo: primaryOpening?.endDate || dateTo, nights: primaryOpening?.nights || minimumNights, minimumSites, weekendsOnly, siteType })} disabled={isWatched}>{isWatched ? <><Check /> Watching</> : <><Bell /> Watch</>}</button>
      </div>
    </article>
  );
}

function SearchControls({ query, setQuery, activeFilter, setActiveFilter, filtersVisible, setFiltersVisible, sortMode, setSortMode, findNearest, resultCount, advancedFilterSummary, clearAdvancedFilters }) {
  return (
    <section className="search-controls">
      <div className="search-row">
        <label className="search-field">
          <Search size={17} />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search a park, region, or state"
          />
          {query && <button onClick={() => setQuery("")} aria-label="Clear search"><X size={15} /></button>}
        </label>
        <button className={`control-button ${sortMode === "nearest" ? "active" : ""}`} onClick={findNearest}>
          <LocateFixed size={16} /> Find me
        </button>
        <button className={`control-button ${filtersVisible ? "active" : ""}`} onClick={() => setFiltersVisible((visible) => !visible)}>
          <Filter size={16} /> Filters
        </button>
        <span className="shown-count">{resultCount} shown</span>
      </div>
      {filtersVisible && (
        <div className="filter-row">
          {filterOptions.map((filter) => (
            <button
              key={filter}
              className={activeFilter === filter ? "active" : ""}
              onClick={() => setActiveFilter(filter)}
            >
              {filter}
            </button>
          ))}
        </div>
      )}
      {advancedFilterSummary && (
        <div className="advanced-filter-summary"><CalendarDays /><span>{advancedFilterSummary}</span><button onClick={clearAdvancedFilters}>Clear advanced</button></div>
      )}
    </section>
  );
}

function DirectoryView({
  query,
  setQuery,
  country,
  setCountry,
  state,
  setState,
  source,
  setSource,
  page,
  setPage,
  canadaFallback,
  officialConnected,
}) {
  const pageSize = 24;
  const [records, setRecords] = useState([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(0);
  const [mode, setMode] = useState("loading");
  const [notice, setNotice] = useState("");
  const [warnings, setWarnings] = useState([]);
  const areaOptions = country === "CA" ? DIRECTORY_PROVINCES : DIRECTORY_STATES;
  const quickAreas = country === "CA" ? DIRECTORY_QUICK_PROVINCES : DIRECTORY_QUICK_STATES;
  const areaName = areaOptions.find(([code]) => code === state)?.[1] || (country === "CA" ? "Canada" : "United States");

  useEffect(() => {
    const controller = new AbortController();
    const normalizedQuery = query.trim().toLowerCase();
    const fallback = (country === "CA" ? canadaFallback : [])
      .filter((record) => !state || record.province === state)
      .filter((record) => source === "all" || record.source === source)
      .filter((record) => !normalizedQuery || [record.name, record.parent, record.organization, record.province].join(" ").toLowerCase().includes(normalizedQuery));

    const fallbackPage = fallback.slice((page - 1) * pageSize, page * pageSize);
    setMode("loading");
    setWarnings([]);
    const fetchJson = (endpoint, params) => fetch(`${endpoint}?${params.toString()}`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("Live directory unavailable");
        return response.json();
      });
    const normalizeRecords = (items, fallbackSource = "federal") => (items || []).map((record) => ({
      ...record,
      source: record.source || fallbackSource,
      parent: record.parent || record.facilityType || record.city || "Public recreation facility",
      province: record.province || record.state,
      officialUrl: record.officialUrl || record.reservationUrl || "https://www.recreation.gov/",
    }));

    let request;
    if (country === "CA") {
      const params = new URLSearchParams({ q: query, limit: String(pageSize), offset: String((page - 1) * pageSize), source });
      if (state) params.set("province", state);
      request = fetchJson("/api/canada-campgrounds", params).then((result) => ({
        records: normalizeRecords(result.facilities),
        total: result.pagination?.total || result.facilities?.length || 0,
        mode: result.mode,
        warnings: result.warnings || [],
        notice: result.notice || result.message || "",
      }));
    } else if (source === "all" && LISTED_STATES.has(state)) {
      const perSourceLimit = Math.ceil(pageSize / 2);
      const offset = (page - 1) * perSourceLimit;
      const federalParams = new URLSearchParams({ q: query, limit: String(perSourceLimit), offset: String(offset) });
      if (state) federalParams.set("state", state);
      const openParams = new URLSearchParams({ q: query, limit: String(perSourceLimit), offset: String(offset), source: "state" });
      if (state) openParams.set("state", state);
      request = Promise.allSettled([
        fetchJson("/api/campgrounds", federalParams),
        fetchJson("/api/us-campgrounds", openParams),
      ]).then(([federalResult, openResult]) => {
        const federal = federalResult.status === "fulfilled" ? federalResult.value : null;
        const open = openResult.status === "fulfilled" ? openResult.value : null;
        const federalRecords = federal?.mode === "official-metadata" ? normalizeRecords(federal.facilities, "federal") : fallbackPage.slice(0, perSourceLimit);
        const openRecords = open?.mode?.includes("open-data") ? normalizeRecords(open.facilities, "state") : [];
        const records = [];
        for (let index = 0; index < Math.max(federalRecords.length, openRecords.length); index += 1) {
          if (federalRecords[index]) records.push(federalRecords[index]);
          if (openRecords[index]) records.push(openRecords[index]);
        }
        const warnings = [
          ...(open?.warnings || []),
          ...(federalResult.status === "rejected" ? ["The federal RIDB source is temporarily unavailable."] : []),
          ...(openResult.status === "rejected" ? ["The state park list didn't load."] : []),
        ];
        return {
          records: records.slice(0, pageSize),
          total: (federal?.pagination?.total || federalRecords.length) + (open?.pagination?.total || openRecords.length),
          // Each page takes a fixed share from both lists, so the longer one sets the page count.
          pages: Math.ceil(Math.max(federal?.pagination?.total || federalRecords.length, open?.pagination?.total || openRecords.length) / perSourceLimit),
          mode: warnings.length ? "partial-open-data" : "open-data",
          warnings,
          notice: open?.notice || federal?.notice || federal?.message || "",
        };
      });
    } else {
      const params = new URLSearchParams({ q: query, limit: String(pageSize), offset: String((page - 1) * pageSize), source: source === "state" ? "state" : "federal" });
      if (state) params.set("state", state);
      const endpoint = source === "state" ? "/api/us-campgrounds" : "/api/campgrounds";
      request = fetchJson(endpoint, params).then((result) => ({
        records: result.mode === "official-metadata" || result.mode?.includes("open-data") ? normalizeRecords(result.facilities, source) : fallbackPage,
        total: result.mode === "official-metadata" || result.mode?.includes("open-data") ? result.pagination?.total || result.facilities?.length || 0 : fallback.length,
        mode: result.mode === "official-metadata" || result.mode?.includes("open-data") ? result.mode : "preview",
        warnings: result.warnings || [],
        notice: result.notice || result.message || "",
      }));
    }

    request
      .then((result) => {
        setRecords(result.records);
        setTotal(result.total);
        setPages(result.pages || 0);
        setMode(result.mode);
        setWarnings(result.warnings);
        setNotice(result.notice);
      })
      .catch((error) => {
        if (error.name === "AbortError") return;
        setRecords(fallbackPage);
        setTotal(fallback.length);
        setPages(0);
        setMode("preview");
        setNotice(country === "CA" ? "Showing an offline Canadian preview while the free open-data endpoint is unavailable." : "Showing the built-in U.S. federal preview while the free directory sources are unavailable.");
      });
    return () => controller.abort();
  }, [canadaFallback, country, officialConnected, page, query, source, state]);

  const pageCount = Math.max(pages || Math.ceil(total / pageSize), 1);
  const chooseCountry = (nextCountry) => {
    setCountry(nextCountry);
    setState(nextCountry === "CA" ? "BC" : "CA");
    setSource("all");
    setPage(1);
  };

  return (
    <main className="directory-page">
      <nav className="directory-mini-nav" aria-label="Directory shortcuts">
        <span>OpenCamp</span><a href="#directory-areas">By state/province</a><a href="#directory-results">Campgrounds</a>
      </nav>

      <header className="directory-heading">
        <p className="section-kicker">Free campground index</p>
        <h1>Browse campgrounds across the U.S. and Canada</h1>
        <p>Places from official government lists, with OpenStreetMap filling gaps in Canada. Rows link to the operator where a website is known. Where OpenCamp has no list for a province or state, it says so.</p>
      </header>

      <section className="directory-controls" aria-label="Directory filters">
        <div className="directory-country-tabs">
          <button className={country === "US" ? "active" : ""} onClick={() => chooseCountry("US")}>United States</button>
          <button className={country === "CA" ? "active" : ""} onClick={() => chooseCountry("CA")}>Canada</button>
        </div>
        <label className="directory-search">
          <Search size={16} />
          <input value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder="Search campground or park" />
          {query && <button onClick={() => { setQuery(""); setPage(1); }} aria-label="Clear directory search"><X size={14} /></button>}
        </label>
        <label className="directory-select-label">{country === "CA" ? "Province / territory" : "State"}
          <select value={state} onChange={(event) => { setState(event.target.value); setPage(1); }}>
            {areaOptions.map(([code, label]) => <option key={code || "all"} value={code}>{label}</option>)}
          </select>
        </label>
        <label className="directory-select-label">Source
          <select value={source} onChange={(event) => { setSource(event.target.value); setPage(1); }}>
            {country === "CA" ? <>
              <option value="all">Parks Canada + provincial</option>
              <option value="federal">Parks Canada only</option>
              <option value="provincial">Provincial / territorial only</option>
            </> : <>
              <option value="all">Federal + state</option>
              <option value="federal">Federal (Recreation.gov)</option>
              <option value="state">State parks</option>
            </>}
          </select>
        </label>
      </section>

      <section className="directory-area-links" id="directory-areas" aria-label="Popular regions">
        <span>Jump to:</span>
        {quickAreas.map((code) => (
          <button key={code} className={state === code ? "active" : ""} onClick={() => { setState(code); setPage(1); }}>{areaOptions.find(([item]) => item === code)?.[1]}</button>
        ))}
        <button className={!state ? "active" : ""} onClick={() => { setState(""); setPage(1); }}>All</button>
      </section>

      <div className="directory-source-note">
        <div><span className={`source-light ${mode === "loading" ? "loading" : ""}`} /> <strong>{mode === "loading" ? "Loading public sources…" : `${total.toLocaleString()} ${total === 1 ? "campground" : "campgrounds"}`}</strong></div>
        <p>{country === "CA" ? "Parks Canada, BC Parks, Nova Scotia and Quebec rows come from official lists. Rows marked OpenStreetMap were mapped by volunteers, so that part is incomplete. None of these rows is a live opening." : source === "federal" ? officialConnected ? "Connected to the official federal RIDB directory." : "The federal directory needs the configured RIDB key; no substitute records are shown." : LISTED_STATES.has(state) ? "Federal rows come from RIDB. State park rows come from the state's own open data." : "Federal rows come from RIDB. OpenCamp has official state park lists for Washington and Michigan only."}</p>
      </div>

      <section className="directory-results" id="directory-results" aria-live="polite">
        <div className="directory-section-heading">
          <h2>{areaName} ({total.toLocaleString()})</h2>
          <span>{country === "CA" ? source === "federal" ? "Parks Canada" : source === "provincial" ? "Provincial / territorial parks" : "Parks Canada + provincial" : source === "federal" ? "Federal public facilities" : source === "state" ? "State parks" : "Federal + state"}</span>
        </div>
        {records.length ? (
          <div className="directory-grid">
            {records.map((record) => (
              <DirectoryRow key={record.id} record={record} country={country} />
            ))}
          </div>
        ) : mode === "loading" ? (
          <div className="directory-loading"><span /><span /><span /><span /></div>
        ) : (
          <div className="empty-state"><Search size={30} /><h2>No matching campgrounds</h2><p>{country === "US" && source === "state" && !LISTED_STATES.has(state) ? "OpenCamp has no official state park list for this choice. It has them for Washington and Michigan." : "Try another name, region, or source."}</p></div>
        )}
      </section>

      {pageCount > 1 && (
        <nav className="directory-pagination" aria-label="Directory pages">
          <button disabled={page <= 1} onClick={() => setPage((current) => Math.max(current - 1, 1))}>Previous</button>
          <span>Page {Math.min(page, pageCount)} of {pageCount}</span>
          <button disabled={page >= pageCount} onClick={() => setPage((current) => Math.min(current + 1, pageCount))}>Next</button>
        </nav>
      )}

      <footer className="directory-disclosure">
        <CircleHelp size={16} />
        <p>{notice || "Directory listings identify public campgrounds; they do not claim live campsite availability."} {warnings.length > 0 && `Temporary source note: ${warnings.join(" · ")}`}</p>
      </footer>
    </main>
  );
}

function MapView({
  campgrounds: results,
  allCampgrounds,
  query,
  setQuery,
  activeFilter,
  setActiveFilter,
  filtersVisible,
  setFiltersVisible,
  openDetails,
  createWatch,
  createAreaWatch,
  minimumNights,
  setMinimumNights,
  minimumSites,
  setMinimumSites,
  adjacentOnly,
  setAdjacentOnly,
  stateFilter,
  setStateFilter,
  siteTypeFilter,
  setSiteTypeFilter,
  featureFilter,
  setFeatureFilter,
  carrierFilter,
  setCarrierFilter,
  dateFromFilter,
  setDateFromFilter,
  dateToFilter,
  setDateToFilter,
  exactDatesFilter,
  setExactDatesFilter,
  userLocation,
  findNearest,
  parkLevel,
  setParkLevel,
  resultNights,
  setResultNights,
  activityFilter,
  setActivityFilter,
  near,
  feedOn,
}) {
  const activity = useActivityFilter(activityFilter, stateFilter, usStateCodesForActivity.has(stateFilter));
  const [showFires, setShowFires] = useState(false);
  const [showChargers, setShowChargers] = useState(false);
  const [overlayStatus, setOverlayStatus] = useState({});
  const [dockVisible, setDockVisible] = useState(true);
  const [liveObservations, setLiveObservations] = useState([]);
  const [showFullCampgrounds, setShowFullCampgrounds] = useState(false);
  const mapRef = useRef(null);
  const [mapDirectoryRecords, setMapDirectoryRecords] = useState([]);
  const [mapDirectoryStatus, setMapDirectoryStatus] = useState("loading");
  const [mapDirectoryWarnings, setMapDirectoryWarnings] = useState([]);
  const [liveAvailabilityRecords, setLiveAvailabilityRecords] = useState([]);
  const [liveAvailabilityStatus, setLiveAvailabilityStatus] = useState("idle");
  const [liveAvailabilityCoverage, setLiveAvailabilityCoverage] = useState({ providers: [], eligible: 0, scanned: 0, matches: 0 });
  const [liveAvailabilityWarnings, setLiveAvailabilityWarnings] = useState([]);
  const [liveAvailabilityFetchedAt, setLiveAvailabilityFetchedAt] = useState("");
  const [showOtherCampgrounds, setShowOtherCampgrounds] = useState(false);
  const dateBounds = useMemo(() => planningDateBounds(), []);
  const usStateCodes = useMemo(() => new Set(DIRECTORY_STATES.slice(1).map(([code]) => code)), []);
  const canadianRegionCodes = useMemo(() => new Set(DIRECTORY_PROVINCES.slice(1).map(([code]) => code)), []);

  useEffect(() => {
    const controller = new AbortController();
    const isAllRegions = stateFilter === "All states";
    const country = isAllRegions ? "all" : usStateCodes.has(stateFilter) ? "US" : canadianRegionCodes.has(stateFilter) ? "CA" : "all";
    const officialParams = new URLSearchParams({ country });
    if (!isAllRegions) officialParams.set("region", stateFilter);
    const requests = [fetch(`/api/map-campgrounds?${officialParams.toString()}`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("Official map index unavailable");
        return response.json();
      })];
    if (showOtherCampgrounds && country === "US") {
      requests.push(fetch(`/api/us-campgrounds?source=state&state=${encodeURIComponent(stateFilter)}&limit=500`, { signal: controller.signal })
        .then((response) => response.ok ? response.json() : Promise.reject(new Error("State park list unavailable"))));
    } else if (showOtherCampgrounds && country === "CA") {
      requests.push(fetch(`/api/canada-campgrounds?source=${stateFilter === "BC" ? "other" : "provincial"}&province=${encodeURIComponent(stateFilter)}&limit=1500`, { signal: controller.signal })
        .then((response) => response.ok ? response.json() : Promise.reject(new Error("Provincial park list unavailable"))));
    }

    setMapDirectoryStatus("loading");
    setMapDirectoryRecords([]);
    setMapDirectoryWarnings([]);
    let successfulSources = 0;
    const normalizeRecords = (records) => records.map((record) => {
          const latitude = Number(record.latitude);
          const longitude = Number(record.longitude);
          // Some official records carry 0, 0 instead of a location.
          if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || (!latitude && !longitude)) return null;
          return {
            id: `map-${record.source || "directory"}-${record.id}`,
            sourceId: record.id,
            name: record.name,
            park: record.parent || record.organization || "Campground directory record",
            region: record.region || record.state || record.province || "North America",
            state: record.state || record.province || (isAllRegions ? "" : stateFilter),
            lat: latitude,
            lng: longitude,
            bookingUrl: record.officialUrl || record.reservationUrl || record.sourceUrl || (country === "CA" ? "" : "https://www.recreation.gov/"),
            directoryOnly: true,
            directorySource: record.source || "federal",
            organization: record.organization || "",
            reservable: record.reservable,
          };
        }).filter(Boolean);
    const mergeUniqueRecords = (current, incoming) => {
        const unique = new globalThis.Map();
        [...current, ...incoming].forEach((record) => unique.set(`${record.name.toLocaleLowerCase()}-${record.lat.toFixed(4)}-${record.lng.toFixed(4)}`, record));
        return [...unique.values()];
    };
    requests.forEach((requestPromise) => {
      requestPromise
        .then((payload) => {
          if (controller.signal.aborted) return;
          successfulSources += 1;
          setMapDirectoryRecords((current) => mergeUniqueRecords(current, normalizeRecords(payload.facilities || [])));
          setMapDirectoryWarnings((current) => [...new Set([...current, ...(payload.warnings || [])])]);
          setMapDirectoryStatus("ready");
        })
        .catch((error) => {
          if (controller.signal.aborted || error.name === "AbortError") return;
          setMapDirectoryWarnings((current) => [...new Set([...current, error.message || "A map source was unavailable."])]);
        });
    });
    Promise.allSettled(requests).then(() => {
      if (controller.signal.aborted || successfulSources > 0) return;
      setMapDirectoryStatus("error");
      setMapDirectoryWarnings((current) => current.length ? current : ["The live campground map index is temporarily unavailable."]);
    });
    return () => controller.abort();
  }, [canadianRegionCodes, showOtherCampgrounds, stateFilter, usStateCodes]);

  const canadian = canadianRegionCodes.has(stateFilter);
  // State parks here get the same place search and official links as Canada. Federal ones are still scanned.
  const stateParks = hasStateChecks(stateFilter);
  const nearPoint = canadian || stateParks ? searchPoint(near.slug, stateFilter, userLocation) : null;
  const { later } = useContext(StayContext);
  const scanReady = Boolean(dateFromFilter && dateToFilter) && usStateCodes.has(stateFilter);
  const nearbySearch = useNearbyOpenings({ enabled: feedOn && !later, point: nearPoint, radius: near.radius, dateFrom: dateFromFilter, dateTo: dateToFilter, flexible: !exactDatesFilter || activeFilter === "Weekends", minimumNights, weekendsOnly: activeFilter === "Weekends" });
  const nearbyResults = useNearbyResults(nearbySearch.payload, { query, parkLevel, resultNights, sortMode: "", userLocation, point: nearPoint, liveFederal: stateParks });
  // Until there is something checked to show, the map keeps the directory places.
  const liveDatesSelected = scanReady || nearbySearch.status === "ready";

  useEffect(() => {
    const controller = new AbortController();
    if (!scanReady) {
      setLiveAvailabilityRecords([]);
      setLiveObservations([]);
      setLiveAvailabilityCoverage({ providers: [], eligible: 0, scanned: 0, matches: 0 });
      setLiveAvailabilityWarnings([]);
      setLiveAvailabilityFetchedAt("");
      setLiveAvailabilityStatus("idle");
      return () => controller.abort();
    }

    const parameters = new URLSearchParams({
      country: "US",
      startDate: dateFromFilter,
      endDate: dateToFilter,
      minimumSites: String(minimumSites),
      searchMode: exactDatesFilter && activeFilter !== "Weekends" ? "exact" : "flexible",
    });
    if (!exactDatesFilter || activeFilter === "Weekends") parameters.set("minimumNights", String(minimumNights));
    if (activeFilter === "Weekends") parameters.set("weekendsOnly", "1");
    if (siteTypeFilter !== "Any site") parameters.set("siteType", siteTypeFilter);
    parameters.set("region", stateFilter);
    const historyScope = [...parameters.entries()].sort(([first], [second]) => first.localeCompare(second)).map(([key, value]) => `${key}=${value}`).join("&");
    const withHistory = (payload) => reconcileAvailabilityHistory(payload, historyScope);
    setLiveAvailabilityStatus("loading");
    setLiveAvailabilityRecords([]);
    setLiveAvailabilityWarnings([]);
    const timeout = window.setTimeout(() => {
      fetchLiveAvailabilityPages(parameters, {
        signal: controller.signal,
        onPage: (payload) => {
          if (controller.signal.aborted) return;
          payload = withHistory(payload);
          setLiveAvailabilityRecords(payload.facilities || []);
          setLiveObservations(payload.observations || []);
          setLiveAvailabilityCoverage(payload.coverage || { providers: [], eligible: 0, scanned: 0, matches: 0 });
          setLiveAvailabilityWarnings(payload.warnings || []);
          setLiveAvailabilityFetchedAt(payload.fetchedAt || new Date().toISOString());
        },
      })
        .then((payload) => {
          if (controller.signal.aborted) return;
          payload = withHistory(payload);
          setLiveAvailabilityRecords(payload.facilities || []);
          setLiveObservations(payload.observations || []);
          setLiveAvailabilityCoverage(payload.coverage || { providers: [], eligible: 0, scanned: 0, matches: 0 });
          setLiveAvailabilityWarnings(payload.warnings || []);
          setLiveAvailabilityFetchedAt(payload.fetchedAt || new Date().toISOString());
          setLiveAvailabilityStatus(!payload.coverage?.scanned && payload.warnings?.length ? "error" : "ready");
        })
        .catch((error) => {
          if (controller.signal.aborted || error.name === "AbortError") return;
          setLiveAvailabilityStatus("error");
          setLiveAvailabilityWarnings([error.message || "Government reservation scan unavailable"]);
        });
    }, 350);
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [activeFilter, dateFromFilter, dateToFilter, exactDatesFilter, minimumNights, minimumSites, scanReady, siteTypeFilter, stateFilter]);

  const mapResults = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    const directoryRecords = mapDirectoryRecords.filter((campground) => {
      if (normalizedQuery && ![campground.name, campground.park, campground.region, campground.state, campground.organization].join(" ").toLocaleLowerCase().includes(normalizedQuery)) return false;
      if (activity.match(campground) === "no") return false;
      return stateFilter === "All states" || !campground.state || campground.state === stateFilter;
    });

    if (!liveDatesSelected) return directoryRecords;
    const seen = nearbyResults.open.map((record) => ({ ...record, lat: record.latitude, lng: record.longitude, directorySource: record.source, seenEarlier: true }));
    if (canadian) {
      return showOtherCampgrounds ? [...seen, ...directoryRecords] : seen;
    }

    const matchedDirectoryIds = new Set();
    const availableRecords = liveAvailabilityRecords.map((facility) => {
      const matchingDirectory = directoryRecords
        .map((record) => ({ record, score: campgroundMatchScore(facility, record) }))
        .filter(({ score }) => score > 0)
        .sort((first, second) => second.score - first.score)[0]?.record;
      if (matchingDirectory) matchedDirectoryIds.add(matchingDirectory.id);
      const latitude = Number(facility.latitude ?? matchingDirectory?.lat);
      const longitude = Number(facility.longitude ?? matchingDirectory?.lng);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || (!latitude && !longitude)) return null;
      return {
        ...(matchingDirectory || {}),
        id: facility.id,
        sourceId: facility.resourceLocationId,
        name: facility.name,
        park: facility.park || matchingDirectory?.park || facility.providerLabel,
        region: matchingDirectory?.region || facility.state || facility.providerLabel,
        state: facility.state || matchingDirectory?.state || "",
        lat: latitude,
        lng: longitude,
        bookingUrl: facility.bookingUrl,
        officialUrl: facility.officialUrl,
        provider: facility.provider,
        country: facility.country,
        resourceLocationId: facility.resourceLocationId,
        facilityId: facility.facilityId,
        directoryOnly: false,
        liveAvailability: true,
        directorySource: facility.source,
        providerLabel: facility.providerLabel,
        availableSiteCount: facility.availableSiteCount,
        availableSiteIds: facility.availableSiteIds || [],
        openings: facility.openings || [],
        mapsScanned: facility.mapsScanned,
        justOpened: Boolean(facility.justOpened),
        openedAt: facility.openedAt || null,
      };
    }).filter(Boolean).filter((campground) => {
      if (normalizedQuery && ![campground.name, campground.park, campground.region, campground.state, campground.providerLabel].join(" ").toLocaleLowerCase().includes(normalizedQuery)) return false;
      if (!matchesParkLevel({ source: campground.directorySource }, parkLevel)) return false;
      if (!matchesNights(campground, resultNights)) return false;
      if (activity.match(campground) === "no") return false;
      if (activeFilter === "Just opened") return campground.justOpened;
      if (activeFilter === "Group-ready") return campground.availableSiteCount >= 2;
      return true;
    });

    if (!showOtherCampgrounds || activeFilter !== "All open") return [...availableRecords, ...seen];
    const unique = new globalThis.Map();
    [...availableRecords, ...seen, ...directoryRecords.filter((record) => !matchedDirectoryIds.has(record.id))].forEach((campground) => {
      if (Number.isFinite(Number(campground.lat)) && Number.isFinite(Number(campground.lng))) unique.set(campground.id, campground);
    });
    return [...unique.values()];
  }, [activeFilter, activity.match, canadian, nearbyResults.open, liveAvailabilityRecords, liveDatesSelected, mapDirectoryRecords, parkLevel, query, resultNights, showOtherCampgrounds, stateFilter]);

  const fullMapResults = useMemo(() => {
    if (!scanReady || !showFullCampgrounds) return [];
    return fullCampgrounds({ facilities: liveAvailabilityRecords, observations: liveObservations }, { minimumSites, query, parkLevel })
      .filter((record) => activity.match(record) !== "no")
      .map((observation) => {
        const lat = Number(observation.latitude);
        const lng = Number(observation.longitude);
        return Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng) ? { ...observation, lat, lng } : null;
      })
      .filter(Boolean)
      .slice(0, 400);
  }, [activity.match, liveAvailabilityRecords, liveObservations, minimumSites, parkLevel, query, scanReady, showFullCampgrounds]);

  const liveMappedCount = mapResults.filter((campground) => campground.liveAvailability).length;
  const directoryPlaceCount = mapResults.filter((campground) => campground.directoryOnly).length;

  const markerStyle = (campground) => {
    const colors = {
      federal: "#4c8bd8",
      "canada-federal": "#56bd86",
      state: "#f0a24b",
      provincial: "#f0a24b",
      "bc-parks": "#f0a24b",
      other: "#a77be6",
    };
    const color = colors[campground.directorySource] || "#7f958a";
    return campground.liveAvailability || campground.seenEarlier
      ? { color: "#102a20", fillColor: color, fillOpacity: 0.96, opacity: 1, weight: 2 }
      // In Canada these places are the results, so they can't fade into the map.
      : canadian && nearbySearch.status !== "ready" ? { color: "#102a20", fillColor: color, fillOpacity: 0.75, opacity: 0.8, weight: 1.5, dashArray: "3 3" }
      : { color, fillColor: color, fillOpacity: 0.2, opacity: 0.55, weight: 1, dashArray: "3 3" };
  };

  const sourceLabel = (campground) => {
    if (campground.liveAvailability) return campground.providerLabel || "Government reservation system";
    if (campground.directorySource === "canada-federal") return "Parks Canada";
    if (campground.directorySource === "bc-parks") return "BC Parks";
    if (["state", "provincial"].includes(campground.directorySource)) return "State / provincial park";
    if (campground.directorySource === "other") return "Private, municipal or other campground";
    return "Recreation.gov RIDB";
  };

  const shareView = async () => {
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt("Copy this map link", url);
    }
  };

  const liveCountLabel = canadian && nearbySearch.status !== "idle"
    ? { loading: "Looking for openings…", error: "Nothing was checked", ready: `${nearbyResults.open.length} seen open near ${nearPoint?.name}` }[nearbySearch.status]
    : canadian ? "Places to check on official sites"
    : liveAvailabilityStatus === "loading"
    ? "Scanning government reservation systems…"
    : liveAvailabilityStatus === "error"
      ? "Live scan unavailable"
      : liveAvailabilityStatus === "ready"
        ? `${liveMappedCount.toLocaleString()} campgrounds open · ${liveAvailabilityCoverage.scanned.toLocaleString()} checked`
        : mapDirectoryStatus === "loading"
          ? "Loading campground index…"
          : `${mapResults.length.toLocaleString()} campgrounds · choose dates for live availability`;
  const checkedTime = liveAvailabilityFetchedAt
    ? new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(liveAvailabilityFetchedAt))
    : "";

  return (
    <main className="map-page">
      <div className="map-toolbar">
        <label className="map-search">
          <Search size={16} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search a campground" />
          {query && <button onClick={() => setQuery("")} aria-label="Clear search"><X size={14} /></button>}
        </label>
        <button className="map-chip reset" onClick={() => {
          setQuery("");
          setActiveFilter("All open");
          setMinimumNights(1);
          setMinimumSites(1);
          setAdjacentOnly(false);
          setStateFilter("All states");
          setSiteTypeFilter("Any site");
          setFeatureFilter("Any feature");
          setCarrierFilter("Any carrier");
          setDateFromFilter("");
          setDateToFilter("");
          setExactDatesFilter(true);
          setShowOtherCampgrounds(false);
          setShowFullCampgrounds(false);
          setParkLevel("all");
          setActivityFilter("");
          setResultNights(0);
        }}>Reset</button>
        {["All open", "Just opened", "Weekends", "Group-ready"].map((filter) => <button key={filter} className={`map-chip ${activeFilter === filter ? "active" : ""}`} onClick={() => {
          setActiveFilter(filter);
          if (filter === "Weekends") setExactDatesFilter(false);
        }}>{filter}</button>)}
        <button className={`map-chip ${showOtherCampgrounds ? "active" : ""}`} onClick={() => setShowOtherCampgrounds((visible) => !visible)}>
          More campground places
        </button>
        <button
          className={`map-chip ${showFullCampgrounds ? "active" : ""}`}
          disabled={!scanReady}
          title={canadian ? "Canadian results never say a campground is full" : scanReady ? "Show the campgrounds this scan checked and found full, so you can watch one" : "Choose dates first"}
          onClick={() => setShowFullCampgrounds((visible) => !visible)}
        >
          Full campgrounds
        </button>
        <button className={`map-chip ${showFires ? "active" : ""}`} aria-pressed={showFires} onClick={() => setShowFires((visible) => !visible)}><Flame size={13} /> Wildfires</button>
        <button className={`map-chip ${showChargers ? "active" : ""}`} aria-pressed={showChargers} onClick={() => setShowChargers((visible) => !visible)}><Zap size={13} /> EV charging</button>
        <button className="map-chip toolbar-toggle" onClick={() => setFiltersVisible((visible) => !visible)}><Filter size={15} /> Filters</button>
        <span className="map-count">{liveCountLabel}</span>
      </div>

      {filtersVisible && (
        <div className="advanced-map-filters" aria-label="Advanced campground filters">
          <label>Search mode
            <select value={exactDatesFilter ? "exact" : "flexible"} onChange={(event) => setExactDatesFilter(event.target.value === "exact")}>
              <option value="exact">Exact stay</option>
              <option value="flexible">Flexible window</option>
            </select>
          </label>
          {!exactDatesFilter && <label>Stay length
            <select value={minimumNights} onChange={(event) => setMinimumNights(Number(event.target.value))}>
              {[1, 2, 3, 4, 5, 7].map((count) => <option key={count} value={count}>{count}+ {count === 1 ? "night" : "nights"}</option>)}
            </select>
          </label>}
          <label>Site type
            <select value={siteTypeFilter} onChange={(event) => setSiteTypeFilter(event.target.value)}>
              <option>Any site</option>
              <option>Tent</option>
              <option>RV</option>
              <option>Electric</option>
              <option>Group</option>
              <option>Cabin / Yurt</option>
            </select>
          </label>
          <label>Group size
            <select value={minimumSites} onChange={(event) => {
              const nextMinimumSites = Number(event.target.value);
              setMinimumSites(nextMinimumSites);
              if (nextMinimumSites < 2) setAdjacentOnly(false);
            }}>
              <option value="1">Any group size</option>
              <option value="2">2+ sites together</option>
              <option value="3">3+ sites together</option>
              <option value="4">4+ sites together</option>
              <option value="6">6+ sites together</option>
            </select>
          </label>
          <label>Park system
            <select value={parkLevel} onChange={(event) => setParkLevel(event.target.value)}>
              {PARK_LEVELS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label>Nights in one opening
            <select value={resultNights} onChange={(event) => setResultNights(Number(event.target.value))}>
              {[0, 2, 3, 4].map((count) => <option key={count} value={count}>{count === 0 ? "Any length" : `${count}+ nights`}</option>)}
            </select>
          </label>
          <ActivitySelect value={activityFilter} onChange={setActivityFilter} />
          <label>State / province
            <select value={stateFilter} onChange={(event) => setStateFilter(event.target.value)}>
              <option>All states</option>
              <optgroup label="United States">
                {DIRECTORY_STATES.slice(1).map(([code, label]) => <option key={`US-${code}`} value={code}>{label}</option>)}
              </optgroup>
              <optgroup label="Canada">
                {DIRECTORY_PROVINCES.slice(1).map(([code, label]) => <option key={`CA-${code}`} value={code}>{label}</option>)}
              </optgroup>
            </select>
          </label>
          <fieldset className="date-filter-group">
            <legend>{exactDatesFilter ? "Exact stay" : "Flexible window"} <span>{exactDatesFilter ? "120-day horizon" : "up to 60 days"}</span></legend>
            <div>
              <input
                aria-label="Arrival date"
                type="date"
                min={dateBounds.min}
                max={dateBounds.max}
                value={dateFromFilter}
                onChange={(event) => {
                  const nextDate = event.target.value;
                  setDateFromFilter(nextDate);
                  if (dateToFilter && nextDate > dateToFilter) setDateToFilter(nextDate);
                }}
              />
              <span>to</span>
              <input aria-label="Departure date" type="date" min={dateFromFilter || dateBounds.min} max={dateBounds.max} value={dateToFilter} onChange={(event) => setDateToFilter(event.target.value)} />
            </div>
          </fieldset>
          <button type="button" onClick={() => {
            setMinimumNights(1);
            setMinimumSites(1);
            setAdjacentOnly(false);
            setStateFilter("All states");
            setSiteTypeFilter("Any site");
            setFeatureFilter("Any feature");
            setCarrierFilter("Any carrier");
            setDateFromFilter("");
            setDateToFilter("");
            setExactDatesFilter(true);
            setParkLevel("all");
            setActivityFilter("");
            setResultNights(0);
          }}>Clear advanced</button>
        </div>
      )}

      <MapContainer center={[45.2, -101.6]} zoom={4} scrollWheelZoom preferCanvas className={`map-canvas ${filtersVisible ? "filters-open" : ""}`}>
        <MapViewport results={mapResults} focus={nearPoint} />
        <MapHandle mapRef={mapRef} />
        <MapOverlays showFires={showFires} showChargers={showChargers} onStatus={setOverlayStatus} />
        {userLocation && (
          <CircleMarker center={[userLocation.lat, userLocation.lng]} radius={6} pathOptions={{ color: "#eaf1ea", fillColor: "#4c8bd8", fillOpacity: 0.9, weight: 2 }}>
            <Popup><div className="map-popup"><strong>You are here</strong><span>Approximate browser location</span></div></Popup>
          </CircleMarker>
        )}
        {fullMapResults.map((observation) => (
          <CircleMarker
            key={`full-${observation.id}`}
            center={[observation.lat, observation.lng]}
            radius={5}
            pathOptions={{ color: "#b4624a", fillColor: "#2a1a16", fillOpacity: 0.75, opacity: 0.9, weight: 2 }}
          >
            <Popup>
              <div className="map-popup">
                <strong>{observation.name}</strong>
                <span>{[observation.park, observation.state].filter(Boolean).join(" · ")}</span>
                <p>{fullCampgroundLabel(observation, minimumSites)}</p>
                <div>
                  <a href={observation.bookingUrl || observation.officialUrl} target="_blank" rel="noreferrer">Official page</a>
                  <button onClick={() => createWatch({ ...observation, region: observation.state, sourceId: observation.targetId }, {
                    dateFrom: dateFromFilter, dateTo: dateToFilter, nights: minimumNights, minimumSites, flexible: !exactDatesFilter, weekendsOnly: activeFilter === "Weekends", siteType: siteTypeFilter,
                  })}>Watch</button>
                </div>
              </div>
            </Popup>
          </CircleMarker>
        ))}
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        {mapResults.map((campground) => {
          const primaryOpening = campground.openings?.find((opening) => opening.availableSiteCount === campground.availableSiteCount) || campground.openings?.[0];
          const openingStart = primaryOpening?.startDate || dateFromFilter;
          const openingEnd = primaryOpening?.endDate || dateToFilter;
          return (
            <CircleMarker
              key={campground.id}
              center={[campground.lat, campground.lng]}
              radius={campground.liveAvailability || campground.seenEarlier ? 7 : canadian ? 6 : 4}
              pathOptions={markerStyle(campground)}
            >
              <Popup>
                <div className="map-popup">
                  <strong>{campground.name}</strong>
                  <span>{campground.park}</span>
                  <p>{campground.seenEarlier
                    ? `Seen open ${openingStart} to ${openingEnd}, ${checkedAge(campground.checkedAt)}${campground.approximateLocation ? ". Marker shows the park, not the campground" : ""}${campground.groupOnly ? ". Group sites only" : ""}`
                    : campground.liveAvailability
                    ? `${campground.availableSiteCount} ${campground.availableSiteCount === 1 ? "site" : "sites"} open · ${openingStart} to ${openingEnd}`
                    : `${sourceLabel(campground)} · listing only`}</p>
                  <div>
                    {!(campground.seenEarlier && campground.bookingUrl) && <OfficialCheck record={campground} />}
                    {campground.bookingUrl && officialCheck(campground)?.url !== campground.bookingUrl && <a href={campground.seenEarlier ? withStay(campground.bookingUrl, { startDate: openingStart, endDate: openingEnd }, near.party) : campground.bookingUrl} target="_blank" rel="noreferrer">{campground.bookingUrl.startsWith("https://www.openstreetmap.org/") ? "Map listing" : campground.seenEarlier ? "Confirm on the official site" : campground.liveAvailability ? "Book these dates" : "Official page"}</a>}
                    {!CANADIAN_PROVINCES.has(campground.state) && !campground.seenEarlier && !operatorOf(campground) && <button onClick={() => createWatch(campground, { dateFrom: openingStart, dateTo: openingEnd, nights: primaryOpening?.nights || minimumNights, minimumSites, siteType: siteTypeFilter })}>Watch</button>}
                  </div>
                </div>
              </Popup>
            </CircleMarker>
          );
        })}
      </MapContainer>

      <div className="map-notes">
        {(canadian || stateParks) && (
          <div className="map-nearby">
            <NearbyPicker province={stateFilter} place={near.slug} setPlace={near.setSlug} radius={near.radius} setRadius={feedOn ? near.setRadius : null} party={near.party} setParty={near.setParty} locateMe={near.locateMe} />
            {canadian ? <p>Openings aren't checked here. Open a campground to go to its official search.</p> : <details className="map-state-parks" open={later || undefined}><summary>State parks aren't checked here. Use their official sites.</summary><RegionChecks region={stateFilter} compact /></details>}
            {later && <p>Your dates are more than two months away. {canadian ? "Open a campground to check its official site" : "Check the state's official site above"} and set its free alert if your park is full.</p>}
            {nearbySearch.status === "error" && <p role="alert">Nothing was checked. {nearbySearch.message}</p>}
            {nearbySearch.status === "ready" && <><NearbyLimits compact payload={nearbySearch.payload} dateTo={dateToFilter} filters={{ siteType: siteTypeFilter, minimumSites, activeFilter }} /><NearbySource payload={nearbySearch.payload} /></>}
          </div>
        )}
        {activity.status !== "off" && <p role="status">{activityNote(activityFilter, activity.status, mapResults.filter((record) => activity.match(record) === "unknown").length)}</p>}
        <OverlayNotes showFires={showFires} showChargers={showChargers} status={overlayStatus} />
      </div>

      <div className="map-legend">
        <p><span className="green" /> Parks Canada</p>
        <p><span className="orange" /> Provincial / state</p>
        {canadian && <p><span className="purple" /> Private, municipal or other</p>}
        <p><span className="blue" /> U.S. federal</p>
        {!canadian && <p><span className="full" /> Checked and full — watch it</p>}
        <small>{canadian
          ? nearbySearch.status === "ready" ? "Bright markers were seen open earlier. A missing campground isn't necessarily full." : "Markers are places. Their availability isn't known."
          : scanReady
          ? liveAvailabilityStatus === "loading"
            ? "Checking the selected stay directly with government reservation systems…"
            : liveAvailabilityStatus === "error"
              ? `The live scan could not finish. ${explainScanWarning(liveAvailabilityWarnings[0])}`
              : `${liveAvailabilityCoverage.providers.join(" + ") || "Government providers"} checked${checkedTime ? ` at ${checkedTime}` : ""}. ${liveMappedCount.toLocaleString()} open campgrounds are mapped.${liveAvailabilityCoverage.matches > liveMappedCount ? ` ${liveAvailabilityCoverage.matches - liveMappedCount} additional matches could not be placed reliably on the map.` : ""}${directoryPlaceCount ? ` ${directoryPlaceCount.toLocaleString()} secondary listings are shown dimmed.` : ""}${fullMapResults.length ? ` ${fullMapResults.length.toLocaleString()} campgrounds were checked and found full; open one to set a watch.` : ""}${nearbyResults.open.length ? ` ${nearbyResults.open.length} more were seen open earlier, not checked now.` : ""}`
          : mapDirectoryStatus === "loading"
            ? "Loading the government campground directory…"
            : "Choose a state and dates to replace listings with live reservable results."}</small>
      </div>
      <div className="map-actions">
        <button onClick={() => findNearest((location) => mapRef.current?.setView([location.lat, location.lng], 9, { animate: true }))}>
          <Navigation /> Near me
        </button>
        <button onClick={shareView}><Share2 /> Share view</button>
      </div>
      {dockVisible && !canadian && (
        <WatchDock
          campground={mapResults.find((campground) => !campground.seenEarlier) || campgrounds[0]}
          onWatch={createWatch}
          onWatchArea={createAreaWatch}
          resultCount={mapResults.filter((campground) => !campground.seenEarlier).length}
          close={() => setDockVisible(false)}
        />
      )}
    </main>
  );
}

function MapHandle({ mapRef }) {
  const map = useMap();
  useEffect(() => {
    mapRef.current = map;
  }, [map, mapRef]);
  return null;
}

function MapViewport({ results, focus }) {
  const map = useMap();

  useEffect(() => {
    if (focus) {
      map.setView([focus.lat, focus.lng], 8, { animate: false });
      return;
    }
    if (results.length === 1) {
      map.setView([results[0].lat, results[0].lng], 10, { animate: false });
      return;
    }

    if (results.length > 1) {
      map.fitBounds(
        results.map((campground) => [campground.lat, campground.lng]),
        { padding: [56, 56], animate: false, maxZoom: 6 },
      );
    }
  }, [focus?.lat, focus?.lng, map, results]);

  return null;
}

function WatchDock({ campground, onWatch, onWatchArea, resultCount, close }) {
  return (
    <form
      className="watch-dock"
      onSubmit={(event) => {
        event.preventDefault();
        onWatchArea();
      }}
    >
      <span><Bell size={17} /> Watch this search <small>{resultCount} parks</small></span>
      <button type="submit">Watch area</button>
      {campground && <button type="button" className="watch-first-result" onClick={() => onWatch(campground)}>Watch first park</button>}
      <button type="button" className="icon-button" onClick={close} aria-label="Close watch bar"><X size={17} /></button>
    </form>
  );
}

function WeatherIcon({ code }) {
  const kind = weatherKind(code);
  if (kind === "clear") return <Sun />;
  if (kind === "partly-cloudy") return <CloudSun />;
  if (kind === "fog") return <CloudFog />;
  if (kind === "rain") return <CloudRain />;
  if (kind === "snow") return <Snowflake />;
  if (kind === "storm") return <CloudLightning />;
  return <Cloud />;
}

function DetailView({ alerts, campground, allCampgrounds, navigate, openDetails, createWatch, watch, communityIntel, saveCommunityIntel }) {
  const [email, setEmail] = useState("");
  const [dateFrom, setDateFrom] = useState(watch?.dateFrom || "");
  const [dateTo, setDateTo] = useState(watch?.dateTo || "");
  const [nights, setNights] = useState(watch?.nights || 2);
  const [minimumSites, setMinimumSites] = useState(watch?.minimumSites || 1);
  const [siteType, setSiteType] = useState(watch?.siteType || "Any site");
  const [weekendsOnly, setWeekendsOnly] = useState(Boolean(watch?.weekendsOnly));
  const [cellCarrier, setCellCarrier] = useState("Verizon");
  const [cellStrength, setCellStrength] = useState("2");
  const [tipText, setTipText] = useState("");
  const [tipName, setTipName] = useState("");
  const [weather, setWeather] = useState({ status: "loading", forecast: [], timezone: "" });
  const isWatched = Boolean(watch);
  const signalSummary = summarizeSignalReports(communityIntel.cellReports);
  const nearby = useMemo(() => nearbyCampgrounds(campground, allCampgrounds, 4), [allCampgrounds, campground]);
  const faqs = [
    {
      question: `How do I reserve a campsite at ${campground.name}?`,
      answer: "Use the official booking link on this page, confirm the site type and dates, then complete the reservation directly with the public booking provider.",
    },
    {
      question: "What should I do when the campground is sold out?",
      answer: "Save your preferred dates here, then use Set official alert to activate Recreation.gov’s free live alert. OpenCamp does not claim to hold or resell a campsite.",
    },
    {
      question: "Are the opening dates on this page live?",
      answer: "Live openings are shown only in Map and List view after you select dates. This planning page links to the official provider but does not invent or cache opening dates.",
    },
    {
      question: "Where do the cell reports and tips go?",
      answer: "In this zero-cost hobby version, your reports stay in this browser. Nothing is published or presented as a shared camper report.",
    },
  ];

  useEffect(() => {
    const controller = new AbortController();
    setWeather({ status: "loading", forecast: [], timezone: "" });
    const url = import.meta.env.DEV
      ? openMeteoForecastUrl(campground.lat, campground.lng)
      : `/api/weather?latitude=${encodeURIComponent(campground.lat)}&longitude=${encodeURIComponent(campground.lng)}`;
    fetch(url, { signal: controller.signal })
      .then((response) => {
        if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("Forecast unavailable");
        return response.json();
      })
      .then((payload) => {
        const forecast = Array.isArray(payload.forecast) ? payload.forecast : normalizeForecast(payload);
        if (!forecast.length) throw new Error("Forecast unavailable");
        setWeather({ status: "ready", forecast, timezone: payload.timezone || "" });
      })
      .catch((error) => {
        if (error.name !== "AbortError") setWeather({ status: "error", forecast: [], timezone: "" });
      });
    return () => controller.abort();
  }, [campground.lat, campground.lng]);

  return (
    <main className="detail-page">
      <button className="back-link" onClick={() => navigate(VIEWS.LIST)}><ChevronRight /> Back to openings</button>
      <section className="detail-hero">
        <img src={campground.image} alt={`${campground.name} landscape`} />
        <div className="detail-gradient" />
        <div className="detail-heading">
          <p>{campground.park}</p>
          <h1>{campground.name}</h1>
          <div className="detail-meta">
            <span><MapPin /> {campground.region}, {campground.state}</span>
            <span>Illustration, not a photo of this campground</span>
          </div>
        </div>
      </section>

      <div className="detail-grid">
        <section>
          <div className="availability-summary">
            <span className="status-dot" />
            <div><strong>Use the live campground scanner</strong><small>Select your dates in Map or List view for provider-confirmed openings</small></div>
            <div className="availability-actions">
              <button className="detail-live-search" onClick={() => navigate(VIEWS.MAP)}>Search live dates</button>
              <a href={campground.bookingUrl} target="_blank" rel="noreferrer"><Bell /> Set official alert</a>
            </div>
          </div>

          <section className="planning-section weather-section" aria-labelledby="weather-heading">
            <div className="planning-heading">
              <span><CloudSun /></span>
              <div><p className="eyebrow">Live coordinate forecast</p><h2 id="weather-heading">Weather here</h2></div>
            </div>
            {weather.status === "loading" && <div className="weather-message">Loading the free forecast…</div>}
            {weather.status === "error" && (
              <div className="weather-message">
                Forecast temporarily unavailable. Check conditions with the official weather service before travel.
              </div>
            )}
            {weather.status === "ready" && (
              <div className="weather-grid">
                {weather.forecast.map((day, index) => (
                  <article key={day.date}>
                    <div><span>{index === 0 ? "Today" : new Date(`${day.date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" })}</span><WeatherIcon code={day.code} /></div>
                    <strong>{day.high}° <small>{day.low}°</small></strong>
                    <p>{day.label}</p>
                    <dl><div><dt>Rain</dt><dd>{day.precipitation}%</dd></div><div><dt><Wind /> Wind</dt><dd>{day.wind} mph</dd></div></dl>
                  </article>
                ))}
              </div>
            )}
            <p className="weather-attribution">Forecast for this campground’s coordinates. Mountain conditions can change quickly. <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Weather data by Open-Meteo <ExternalLink /></a></p>
          </section>

          <div className="detail-card two-column-card">
            <div>
              <div className="feature-icon"><Mountain /></div>
              <small>Setting</small>
              <strong>{campground.setting}</strong>
              <p>{campground.description}</p>
            </div>
            <div>
              <div className="feature-icon"><Clock3 /></div>
              <small>Availability source</small>
              <strong>Government systems only</strong>
              <p>OpenCamp reports openings only after checking a connected government reservation provider for the selected stay.</p>
            </div>
          </div>

          <section className="planning-section" aria-labelledby="cell-heading">
            <div className="planning-heading">
              <span><Radio /></span>
              <div><p className="eyebrow">Private planning notes</p><h2 id="cell-heading">Cell coverage reports</h2></div>
            </div>
            <div className="signal-card">
              {signalSummary.map((summary) => (
                <div className="signal-row" key={summary.carrier}>
                  <strong>{summary.carrier}</strong>
                  <span className="signal-track"><i style={{ width: `${summary.average === null ? 0 : (summary.average / 4) * 100}%` }} /></span>
                  <small>{summary.average === null ? "No reports" : `${summary.average.toFixed(1)}/4 · ${summary.count}`}</small>
                </div>
              ))}
              <form
                className="signal-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  saveCommunityIntel(campground.id, "cellReports", {
                    carrier: cellCarrier,
                    strength: Number(cellStrength),
                    createdAt: new Date().toISOString(),
                  });
                }}
              >
                <label>Carrier<select value={cellCarrier} onChange={(event) => setCellCarrier(event.target.value)}>{["AT&T", "T-Mobile", "Verizon", "Other"].map((carrier) => <option key={carrier}>{carrier}</option>)}</select></label>
                <label>Signal<select value={cellStrength} onChange={(event) => setCellStrength(event.target.value)}>{[0, 1, 2, 3, 4].map((strength) => <option key={strength} value={strength}>{strength}/4 {strength === 0 ? "· none" : strength === 4 ? "· strong" : ""}</option>)}</select></label>
                <button type="submit">Save report</button>
              </form>
              <p className="signal-disclosure">Any report you add stays only in this browser and is not presented as a community-wide report.</p>
            </div>
          </section>

          <section className="planning-section" aria-labelledby="tips-heading">
            <div className="planning-heading">
              <span><MessageSquare /></span>
              <div><p className="eyebrow">Your private planning notes</p><h2 id="tips-heading">Insider tips</h2></div>
            </div>
            <form
              className="tip-form"
              onSubmit={(event) => {
                event.preventDefault();
                const text = tipText.trim();
                if (!text) return;
                saveCommunityIntel(campground.id, "tips", {
                  id: `${Date.now()}-${text.slice(0, 12)}`,
                  name: tipName.trim() || "Camper",
                  text,
                  createdAt: new Date().toISOString(),
                });
                setTipText("");
                setTipName("");
              }}
            >
              <textarea value={tipText} onChange={(event) => setTipText(event.target.value)} maxLength={320} placeholder="Best sites, road access, shade, cell service, when to arrive…" />
              <div><input value={tipName} onChange={(event) => setTipName(event.target.value)} maxLength={40} placeholder="Name (optional)" /><button type="submit">Save tip</button></div>
            </form>
            {communityIntel.tips.length > 0 && (
              <div className="saved-tips">
                {communityIntel.tips.slice().reverse().map((tip) => <article key={tip.id}><p>{tip.text}</p><small>{tip.name} · saved in this browser</small></article>)}
              </div>
            )}
          </section>

          <section className="planning-section" aria-labelledby="faq-heading">
            <div className="planning-heading">
              <span><CircleHelp /></span>
              <div><p className="eyebrow">Straight answers</p><h2 id="faq-heading">{campground.name} FAQ</h2></div>
            </div>
            <div className="faq-list">
              {faqs.map((faq) => <details key={faq.question}><summary>{faq.question}</summary><p>{faq.answer}</p></details>)}
            </div>
          </section>

          <section className="planning-section" aria-labelledby="nearby-heading">
            <div className="planning-heading">
              <span><Navigation /></span>
              <div><p className="eyebrow">Keep exploring</p><h2 id="nearby-heading">Campgrounds near {campground.name}</h2></div>
            </div>
            <div className="nearby-grid">
              {nearby.map((nearbyCampground) => (
                <button key={nearbyCampground.id} onClick={() => openDetails(nearbyCampground)}>
                  <strong>{nearbyCampground.name}</strong>
                  <span>{Math.round(nearbyCampground.distance).toLocaleString()} mi away · {nearbyCampground.region}</span>
                </button>
              ))}
            </div>
          </section>
        </section>

        <aside>
          <form
            className="watch-card"
            onSubmit={(event) => {
              event.preventDefault();
              const values = new FormData(event.currentTarget);
              createWatch(campground, {
                email: values.get("email"),
                dateFrom: values.get("dateFrom"),
                dateTo: values.get("dateTo"),
                nights: values.get("nights"),
                minimumSites: values.get("minimumSites"),
                siteType: values.get("siteType"),
                weekendsOnly: values.get("weekendsOnly") === "on",
                flexible: Date.parse(values.get("dateTo")) - Date.parse(values.get("dateFrom")) > Number(values.get("nights")) * 86400000,
              });
            }}
          >
            <Bell />
            <h2>{isWatched ? "You’re watching this campground" : "Watch the next opening"}</h2>
            <p>Save this park and your dates in this browser.{alerts?.enabled ? " Add your email to hear about openings when OpenCamp is closed." : ""}</p>
            {alerts?.enabled && <>
              <label htmlFor="watch-email">Email address <span>optional</span></label>
              <input id="watch-email" name="email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
            </>}
            <label>Date preference</label>
            <div className="date-inputs">
              <input name="dateFrom" type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} />
              <span>to</span>
              <input name="dateTo" type="date" value={dateTo} min={dateFrom || undefined} onChange={(event) => setDateTo(event.target.value)} />
            </div>
            <div className="watch-preference-grid">
              <label>Consecutive nights
                <select name="nights" value={nights} onChange={(event) => setNights(event.target.value)}>
                  {[1, 2, 3, 4, 5, 6, 7].map((value) => <option key={value} value={value}>{value}+ {value === 1 ? "night" : "nights"}</option>)}
                </select>
              </label>
              <label>Sites together
                <select name="minimumSites" value={minimumSites} onChange={(event) => {
                  const nextMinimumSites = event.target.value;
                  setMinimumSites(nextMinimumSites);
                }}>
                  {[1, 2, 3, 4, 5, 6].map((value) => <option key={value} value={value}>{value}+ {value === 1 ? "site" : "sites"}</option>)}
                </select>
              </label>
            </div>
            <label>Site type</label>
            <select name="siteType" value={siteType} onChange={(event) => setSiteType(event.target.value)}>
              {["Any site", "Tent", "RV", "Electric", "Group", "Cabin / Yurt"].map((value) => <option key={value}>{value}</option>)}
            </select>
            <label className="check-row">
              <input name="weekendsOnly" type="checkbox" checked={weekendsOnly} onChange={(event) => setWeekendsOnly(event.target.checked)} />
              <span>Only stays that start on a Friday</span>
            </label>
            <button className="button primary" type="submit">{isWatched ? "Update watch" : "Save free watch"}</button>
          </form>
          <div className="quick-facts">
            <h3>Quick facts</h3>
            <p><TentTree /> {campground.siteTypes.join(", ")}</p>
            <p><Users /> {campground.groupReady ? "Group options available" : "Individual sites"}</p>
            <p><Waves /> {campground.features.join(", ")}</p>
          </div>
        </aside>
      </div>
    </main>
  );
}

function DirectoryRow({ record, country }) {
  const check = useOfficialCheck(record);
  const badge = record.curatedFallback ? "Example" : record.communityMaintained ? "OpenStreetMap" : ["provincial", "bc-parks", "state", "other"].includes(record.source) ? record.officialRecord ? record.organization : "Example" : country === "CA" ? "Parks Canada" : "RIDB";
  return (
    <div className="directory-row">
      {/* Some registered campgrounds have no website. */}
      <a href={record.officialUrl || undefined} target="_blank" rel="noreferrer">
        <strong>{record.name}</strong>
        <small>{record.parent || record.organization}</small>
      </a>
      {check?.bookable && <a className="directory-check" href={check.url} title={check.note} target="_blank" rel="noreferrer">Check availability</a>}
      <span className={`directory-source-badge ${["Example", "OpenStreetMap"].includes(badge) ? "community" : "official"}`}>{badge}</span>
      {record.officialUrl ? <ExternalLink size={14} /> : <span />}
    </div>
  );
}

function AlertsView({ watches, removeWatch, navigate, systemStatus, setToast, watchScanResults, scanWatchesNow }) {
  const enableBrowserNotifications = async () => {
    if (!("Notification" in window)) {
      setToast("Browser notifications are unavailable here");
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission === "granted") {
      new Notification("OpenCamp notifications enabled", { body: "Your saved campground watches can now notify you while OpenCamp is open." });
      setToast("Browser notifications enabled");
    } else {
      setToast("Notification permission was not granted");
    }
  };

  return (
    <main className="alerts-page">
      <div className="page-heading">
        <p className="eyebrow"><span /> Saved locally in this browser</p>
        <h1>My campground watches</h1>
        <p>OpenCamp rescans dated watches every five minutes while this laptop page is open. Canadian campgrounds and some state parks are saved but not rescanned, so use the park's own alert. No account is required.</p>
        {watches.length > 0 && <button className="button secondary small watch-refresh" type="button" onClick={scanWatchesNow}><Radio /> Scan now</button>}
      </div>
      {watches.length === 0 ? (
        <div className="empty-state alerts-empty">
          <Bell size={34} />
          <h2>No watches yet</h2>
          <p>Choose Watch on any campground to add it here.</p>
          <button className="button primary" onClick={() => navigate(VIEWS.MAP)}>Browse the map</button>
        </div>
      ) : (
        <section className="watch-list">
          {watches.map((watch) => {
            const scan = watchScanResults[watch.id] || { status: isBookmarkWatch(watch) ? "not-checked" : watch.dateFrom && watch.dateTo ? "scanning" : "needs-dates", count: 0 };
            const checked = scan.lastCheckedAt ? new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(scan.lastCheckedAt)) : "";
            return <article key={watch.id}>
              <div className="watch-icon"><Bell /></div>
              <div>
                <strong>{watch.name}</strong>
                <p>{watch.region}</p>
                <small>{watch.kind === "area" ? `${watch.filterLabel || "All open"} · saved map criteria` : watch.dateFrom || watch.dateTo ? `${watch.dateFrom || "Any date"} → ${watch.dateTo || "Any date"}` : "Any dates"}</small>
                {watch.kind === "area" && (watch.dateFrom || watch.dateTo) && <small className="watch-preferences">{watch.dateFrom || "Any start"} → {watch.dateTo || "Any end"} · {watch.exactDates ? "Exact-date match" : "Any overlap"}</small>}
                <small className="watch-preferences">{watch.nights || 1}+ {(watch.nights || 1) === 1 ? "night" : "nights"} · {watch.minimumSites || 1}+ {watch.adjacentOnly ? "adjacent " : ""}{(watch.minimumSites || 1) === 1 ? "site" : "sites"} · {watch.siteType || "Any site"}{watch.feature && watch.feature !== "Any feature" ? ` · ${watch.feature}` : ""}{watch.carrier && watch.carrier !== "Any carrier" ? ` · ${watch.carrier}` : ""}{watch.weekendsOnly ? " · Weekends" : ""}</small>
              </div>
              <span className={`watch-status ${scan.status}`}><i /> {scan.status === "open" ? `${scan.count} open` : scan.status === "closed" ? "No opening" : scan.status === "scanning" ? "Checking…" : scan.status === "error" ? "Retry needed" : scan.status === "not-checked" ? "Not checked automatically" : "Add dates"}{checked && <small> · {checked}</small>}</span>
              {isBookmarkWatch(watch) && watch.kind !== "area"
                ? <OfficialCheck record={watch} stay={stayToCheck({ ...watch, nights: watch.nights || 1 })}>{watch.bookingUrl && <a className="watch-check-link" href={watch.bookingUrl} target="_blank" rel="noreferrer">Official page <ExternalLink /></a>}</OfficialCheck>
                : watch.bookingUrl && <a className="watch-check-link" href={watch.bookingUrl} target="_blank" rel="noreferrer">Set official alert <ExternalLink /></a>}
              {watch.searchUrl && <a className="watch-check-link" href={watch.searchUrl}>Open search <Map /></a>}
              <button onClick={() => removeWatch(watch)} aria-label={`Remove ${watch.name}`}><X /></button>
              <WatchEmailForm watch={watch} alerts={systemStatus.alerts} />
            </article>;
          })}
        </section>
      )}
      <section className="delivery-note">
        <div><Bell /><span><strong>{systemStatus.alerts?.enabled ? "Browser rescans and email alerts" : "Free in-browser rescans"}</strong><EmailDeliveryNote alerts={systemStatus.alerts} openEmailAlerts={() => navigate(VIEWS.EMAIL)} /></span></div>
        <button type="button" onClick={enableBrowserNotifications}>Enable browser notifications</button>
      </section>
    </main>
  );
}

function GuidesView({ navigate }) {
  return (
    <main className="guides-page">
      <div className="page-heading guides-heading">
        <h1><BookOpen /> Practical campground guides</h1>
        <p>Short, useful ways to plan around sold-out parks, cancellation windows, and official booking systems—without paying for another tool.</p>
      </div>
      <section className="guide-grid">
        {campingGuides.map((guide) => (
          <article key={guide.title}>
            <a href={guide.url} target="_blank" rel="noreferrer">
              <span>{guide.category}</span>
              <h2>{guide.title} <ExternalLink /></h2>
              <p>{guide.summary} {guide.tips[0]}</p>
            </a>
          </article>
        ))}
      </section>
      <div className="guides-footer"><button onClick={() => navigate(VIEWS.LIST)}>OpenCamp home</button><span>·</span><button onClick={() => navigate(VIEWS.MAP)}>Live map</button></div>
    </main>
  );
}

function TripsView({ campgrounds, tripStopIds, setTripStopIds, toggleTripStop, setToast }) {
  const [stopQuery, setStopQuery] = useState("");
  const selectedStops = tripStopIds.map((id) => campgrounds.find((campground) => campground.id === id)).filter(Boolean);
  const availableStops = campgrounds.filter((campground) => [campground.name, campground.park, campground.region, campground.state]
    .join(" ")
    .toLowerCase()
    .includes(stopQuery.trim().toLowerCase()));

  const shareTrip = async () => {
    if (tripStopIds.length < 2) {
      setToast("Add at least two stops to share this trip");
      return;
    }
    const url = `${window.location.origin}${VIEW_PATHS[VIEWS.TRIPS]}?stops=${tripStopIds.join(",")}`;
    try {
      await navigator.clipboard.writeText(url);
      setToast("Shareable trip link copied");
    } catch {
      window.prompt("Copy this trip link", url);
    }
  };

  return (
    <main className="trips-page">
      <div className="page-heading trips-heading">
        <h1><Route /> Camping road-trip itineraries</h1>
        <p>Start with a ready-made public-lands route or build your own from the mapped campgrounds. Every itinerary stays free and can be reopened from its link.</p>
      </div>

      <section className="trip-presets" aria-label="Ready-made camping trips">
        {tripPresets.map((trip) => (
          <button key={trip.name} onClick={() => setTripStopIds(trip.stopIds)}>
            <Route />
            <span><strong>{trip.name}</strong><p>{trip.summary}</p><small>{trip.days} days · {trip.stopIds.length} stops</small></span>
            <ChevronRight />
          </button>
        ))}
      </section>

      <section className="trip-builder">
        <div className="trip-builder-heading">
          <div><p className="section-kicker">Build your own</p><h2>Choose stops in driving order</h2></div>
          <button className="button secondary small" onClick={() => setTripStopIds([])}>Clear trip</button>
        </div>
        <p className="trip-helper">Select at least two stops. Click a selected stop again to remove it, then copy a link anyone can open.</p>
        <label className="trip-search"><Search /><input value={stopQuery} onChange={(event) => setStopQuery(event.target.value)} placeholder="Filter stops by park, region, or state" /></label>
        <div className="trip-stop-options">
          {availableStops.map((campground) => {
            const selectedIndex = tripStopIds.indexOf(campground.id);
            return (
              <button key={campground.id} className={selectedIndex >= 0 ? "selected" : ""} onClick={() => toggleTripStop(campground.id)}>
                {selectedIndex >= 0 && <b>{selectedIndex + 1}</b>}
                <span><strong>{campground.region}</strong><small>{campground.state} · {campground.park}</small></span>
                {selectedIndex >= 0 ? <Check /> : <ChevronRight />}
              </button>
            );
          })}
        </div>

        <div className="itinerary-panel">
          <div>
            <h3>Your itinerary</h3>
            {selectedStops.length === 0 ? (
              <p>Choose stops above to start building.</p>
            ) : (
              <ol>{selectedStops.map((campground) => <li key={campground.id}><span>{campground.region}</span><small>{campground.park}</small></li>)}</ol>
            )}
          </div>
          <button className="button primary" onClick={shareTrip} disabled={selectedStops.length < 2}><Copy /> Copy shareable trip</button>
        </div>
      </section>
    </main>
  );
}
