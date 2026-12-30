import { useContext, useEffect, useMemo, useState } from "react";
import { CircleHelp, Clock3, ExternalLink, LocateFixed } from "lucide-react";
import { distanceFrom, matchesNights, matchesParkLevel, sortLiveFacilities } from "../lib/liveResults.js";
import { MAX_PARTY, withStay } from "../lib/officialBooking.js";
import { OfficialCheck, StayContext } from "./OfficialCheck.jsx";
import { beyondFeed, checkedAge, FEED_MAX_RESULTS, filtersNotApplied, nearPlace, placesIn, RADIUS_CHOICES, roundCoordinate } from "../lib/nearby.js";

const EMPTY = { status: "idle", payload: null, message: "" };

/** The point a place search starts from: a listed place in this province or state, or the visitor's own location. */
export function searchPoint(slug, province, userLocation) {
  if (slug === "me") return userLocation ? { ...userLocation, name: "you" } : null;
  const place = nearPlace(slug);
  return place?.provinces.includes(province) ? place : null;
}

/** One request per search. Nothing is asked until a place and dates are chosen. */
export function useNearbyOpenings({ enabled, point, radius, dateFrom, dateTo, flexible, minimumNights, weekendsOnly }) {
  const [state, setState] = useState(EMPTY);
  const lat = point ? roundCoordinate(point.lat) : null;
  const lng = point ? roundCoordinate(point.lng) : null;
  const ready = enabled && lat !== null && Boolean(dateFrom && dateTo) && dateFrom < dateTo;
  useEffect(() => {
    if (!ready) {
      setState(EMPTY);
      return undefined;
    }
    const controller = new AbortController();
    setState({ ...EMPTY, status: "loading" });
    const parameters = new URLSearchParams({ source: "nearby", lat: String(lat), lng: String(lng), radius: String(radius), startDate: dateFrom, endDate: dateTo });
    if (flexible) {
      parameters.set("searchMode", "flexible");
      parameters.set("minimumNights", String(minimumNights));
      if (weekendsOnly) parameters.set("weekendsOnly", "1");
    }
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/live-availability?${parameters}`, { signal: controller.signal });
        const payload = response.headers.get("content-type")?.includes("application/json") ? await response.json() : {};
        if (!response.ok || !Array.isArray(payload.facilities)) throw new Error(payload.error || "The search for openings seen earlier isn't available right now.");
        setState({ status: "ready", payload, message: "" });
      } catch (error) {
        if (!controller.signal.aborted) setState({ status: "error", payload: null, message: error.message });
      }
    }, 400);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [dateFrom, dateTo, flexible, lat, lng, minimumNights, radius, ready, weekendsOnly]);
  return state;
}

/** Applies the filters the feed can support, nearest to the chosen place first. */
export function useNearbyResults(payload, { query, parkLevel, resultNights, sortMode, userLocation, point, liveFederal = false }) {
  return useMemo(() => {
    const words = query.trim().toLocaleLowerCase();
    // Where Recreation.gov is scanned live, an older sighting of the same campground would only confuse.
    const keep = (record) => !(liveFederal && record.source === "federal") && (!words || [record.name, record.park, record.state].join(" ").toLocaleLowerCase().includes(words)) && matchesParkLevel(record, parkLevel);
    const withDistance = (records) => records
      .map((record) => ({ ...record, distance: distanceFrom(point, record) }))
      .sort((first, second) => (first.distance ?? Infinity) - (second.distance ?? Infinity));
    const open = withDistance((payload?.facilities || []).filter((record) => keep(record) && matchesNights(record, resultNights)));
    return {
      open: ["name", "soonest"].includes(sortMode) || (sortMode === "nearest" && userLocation) ? sortLiveFacilities(open, sortMode, userLocation) : open,
      other: withDistance((payload?.otherDates || []).filter(keep)),
    };
  }, [liveFederal, parkLevel, payload, point, query, resultNights, sortMode, userLocation]);
}

export function NearbyPicker({ province, place, setPlace, radius, setRadius, party, setParty, locateMe }) {
  return (
    <div className="nearby-picker">
      <label>Search near
        <select value={searchPoint(place, province, { lat: 0, lng: 0 }) ? place : ""} onChange={(event) => (event.target.value === "me" ? locateMe() : setPlace(event.target.value))}>
          <option value="">Choose a place</option>
          <option value="me">My location</option>
          {placesIn(province).map((item) => <option key={item.slug} value={item.slug}>{item.name.replace(/^the /, "")}</option>)}
        </select>
      </label>
      {setRadius && <label>Distance
        <select value={radius} onChange={(event) => setRadius(Number(event.target.value))}>
          {RADIUS_CHOICES.map((miles) => <option key={miles} value={miles}>{miles} miles</option>)}
        </select>
      </label>}
      <label>People
        <select value={party} onChange={(event) => setParty(Number(event.target.value))}>
          {Array.from({ length: MAX_PARTY }, (_, index) => <option key={index} value={index + 1}>{index + 1}</option>)}
        </select>
      </label>
    </div>
  );
}

function Confirm({ record }) {
  const { party } = useContext(StayContext);
  const { startDate, endDate } = record.openings[0];
  if (record.bookingUrl) return <a className="button primary small" href={withStay(record.bookingUrl, { startDate, endDate }, party)} target="_blank" rel="noreferrer">Confirm on the official site <ExternalLink /></a>;
  return <OfficialCheck record={record} stay={{ startDate, endDate }}><span className="nearby-nolink">No verified official link. Search for it on the park's own site.</span></OfficialCheck>;
}

/** What someone must know before relying on these results. Used by both the list and the map. */
export function NearbyLimits({ payload, dateTo, filters, compact = false }) {
  const skipped = filtersNotApplied(filters);
  return (
    <>
      {skipped.length > 0 && <p className="nearby-warning">Not applied here: {skipped.join(", ")}. This source doesn't publish that, so check it on the official site.</p>}
      {beyondFeed(dateTo) && <p className="nearby-warning">Your dates are further ahead than this source seems to cover (about 60 days). No result here doesn't mean the parks are full.</p>}
      {payload?.cutOff && <p className="nearby-warning">Only the nearest {FEED_MAX_RESULTS} campgrounds are included, so some may be missing. Choose a shorter distance.</p>}
      {payload && !compact && <p>A campground that isn't listed had no opening in this source. It isn't necessarily full.</p>}
    </>
  );
}

export function NearbySource({ payload }) {
  if (!payload) return null;
  return (
    <>
      <p>These openings were seen earlier, not checked now{payload.oldestCheck ? `. The oldest was ${checkedAge(payload.oldestCheck)}` : ""}. Confirm on the official site before you travel.</p>
      <p className="nearby-attribution">Source: <a href="https://campsage.app" target="_blank" rel="noreferrer">CampSage</a>. {payload.attribution.replace(/^CampSage \(https:\/\/campsage\.app\)\.\s*/, "")}</p>
    </>
  );
}

export function PlaceChoices({ province, setPlace, locateMe }) {
  return (
    <div className="empty-state compact">
      <LocateFixed size={28} /><h3>Where do you want to camp?</h3>
      <p>Pick a place to see what's around it.</p>
      <div className="nearby-choices">
        {placesIn(province).slice(0, 8).map((place) => <button key={place.slug} onClick={() => setPlace(place.slug)}>{place.name.replace(/^the /, "")}</button>)}
        <button onClick={locateMe}>My location</button>
      </div>
    </div>
  );
}

export function NearbyResults({ province, later, liveFederal = false, point, search, results, dateFrom, dateTo, filters, setPlace, locateMe }) {
  const [showOther, setShowOther] = useState(false);
  if (!point) return <PlaceChoices province={province} setPlace={setPlace} locateMe={locateMe} />;
  if (!dateFrom || !dateTo || dateFrom >= dateTo) return <div className="empty-state compact"><Clock3 size={28} /><h3>Choose arrival and departure dates</h3><p>Then you'll see openings around {point.name} for your whole stay.</p></div>;
  if (later) return <p className="area-note">Openings seen earlier only reach about 60 days ahead, so we didn't look for your dates. That says nothing about whether parks are full.</p>;
  if (search.status === "error") return <div className="empty-state compact" role="alert"><CircleHelp size={28} /><h3>Nothing was checked</h3><p>{search.message}</p></div>;
  if (search.status !== "ready") return <div className="empty-state compact" role="status"><Clock3 size={28} /><h3>Looking for openings near {point.name}…</h3></div>;

  // An empty list isn't an answer about openings: the source may not cover this area at all.
  if (!results.open.length && !results.other.length) return <div className="empty-state compact"><CircleHelp size={28} /><h3>Nothing listed near {point.name}</h3><p>This source had no {liveFederal ? "state parks" : "campgrounds"} here that match. It may not cover them, so use the official sites.</p></div>;

  return (
    <>
      <div className="nearby-limits"><NearbyLimits payload={search.payload} dateTo={dateTo} filters={filters} /></div>
      {!results.open.length && <div className="empty-state compact"><CircleHelp size={28} /><h3>No opening found for these dates</h3><p>Try a longer distance or other dates, or check the parks' official sites.</p></div>}
      {results.open.map((record) => (
        <article className="camp-card nearby-card" key={record.id}>
          <div className="nearby-card-head">
            <div>
              <h3>{record.name}</h3>
              <p>{[record.park, record.approximateLocation ? "exact location not given" : record.distance !== null ? `about ${Math.max(1, Math.round(record.distance))} mi from ${point.name}` : ""].filter(Boolean).join(" · ")}</p>
            </div>
            {record.state && <span className="state-chip">{record.state}</span>}
          </div>
          <ul>
            {record.openings.slice(0, 5).map((opening) => <li key={`${opening.startDate}-${opening.endDate}`}><strong>{opening.startDate} – {opening.endDate}</strong> <span>{opening.nights} {opening.nights === 1 ? "night" : "nights"}</span></li>)}
          </ul>
          {record.groupOnly && <p className="nearby-warning">Group sites only</p>}
          <div className="nearby-card-foot">
            <span><Clock3 size={13} /> Seen open, {checkedAge(record.checkedAt)}</span>
            <Confirm record={record} />
          </div>
        </article>
      ))}
      {results.other.length > 0 && (
        <section className="full-campgrounds" aria-label="Campgrounds with other dates">
          <button className="full-campgrounds-toggle" onClick={() => setShowOther((shown) => !shown)} aria-expanded={showOther}>
            <CircleHelp size={15} />
            <span><strong>{results.other.length} nearby with openings on other dates</strong><small>This source lists up to 6 openings per campground, so your dates may still be free. Check the official site.</small></span>
          </button>
          {showOther && (
            <div className="full-campground-list">
              {results.other.map((record) => (
                <article key={record.id}>
                  <div><strong>{record.name}</strong><small>{[record.park, record.state].filter(Boolean).join(" · ")}</small><small>{checkedAge(record.checkedAt)}{record.listMayBeCut ? " · list may be cut short" : ""}</small></div>
                  {record.bookingUrl && <a href={withStay(record.bookingUrl, dateFrom && dateTo ? { startDate: dateFrom, endDate: dateTo } : null)} target="_blank" rel="noreferrer">Official page <ExternalLink size={12} /></a>}
                </article>
              ))}
            </div>
          )}
        </section>
      )}
    </>
  );
}
