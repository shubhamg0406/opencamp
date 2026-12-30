import { useEffect, useMemo, useState } from "react";
import { CircleHelp, ExternalLink } from "lucide-react";
import { distanceFrom, matchesParkLevel } from "../lib/liveResults.js";
import { operatorOf } from "../lib/officialBooking.js";
import { OfficialCheck } from "./OfficialCheck.jsx";

const SHOWN = 30;

/** State parks near a place, each with its official search. Places only: OpenCamp can't check them. */
export function StateParkPlaces({ region, point, radius, query, parkLevel, matchActivity, unapplied }) {
  const [state, setState] = useState({ status: "loading", records: [] });

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading", records: [] });
    fetch(`/api/us-campgrounds?source=state&state=${region}&limit=500`, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error("unavailable"))))
      .then((payload) => {
        const records = (payload.facilities || []).map((record) => ({ ...record, park: record.parent || record.organization })).filter(operatorOf);
        setState({ status: payload.warnings?.length ? "error" : payload.hasList ? "ready" : "unlisted", records });
      })
      .catch(() => { if (!controller.signal.aborted) setState({ status: "error", records: [] }); });
    return () => controller.abort();
  }, [region]);

  const places = useMemo(() => {
    const words = query.trim().toLocaleLowerCase();
    return state.records
      .filter((record) => !words || [record.name, record.park, record.organization].join(" ").toLocaleLowerCase().includes(words))
      .filter((record) => matchesParkLevel(record, parkLevel) && matchActivity(record) !== "no")
      .map((record) => ({ ...record, distance: distanceFrom(point, record) }))
      .filter((record) => record.distance !== null && record.distance <= radius)
      .sort((first, second) => first.distance - second.distance);
  }, [matchActivity, parkLevel, point.lat, point.lng, query, radius, state.records]);

  if (state.status === "loading") return <p className="area-note" role="status">Loading state parks near {point.name}…</p>;
  if (state.status === "unlisted") return <p className="area-note">OpenCamp has no official list of this state's park campgrounds. Use the booking sites above to find one near {point.name}.</p>;
  if (state.status === "error") return <p className="area-note">The list of state parks didn't load. Use the booking sites above to find one near {point.name}.</p>;
  if (!places.length) return <p className="area-note">No state park campground in the state's open data matches within {radius} miles of {point.name}. The list may not be complete, so check the booking sites above.</p>;
  return (
    <section aria-label="State parks to check">
      <h3 className="state-parks-heading">State parks near {point.name} ({places.length})</h3>
      {unapplied.length > 0 && <p className="nearby-warning">Not applied to these places: {unapplied.join(", ")}. Check on the official site.</p>}
      <p className="area-note">From the state's own open data, which may not be complete.</p>
      <div className="place-list">
        {places.slice(0, SHOWN).map((place) => (
          <article className="camp-card place-card" key={place.id}>
            <div>
              <h3>{place.name}</h3>
              <p>about {Math.max(1, Math.round(place.distance))} mi away</p>
              <span className="place-unknown"><CircleHelp size={12} /> Availability unknown</span>
            </div>
            <span className="state-chip">{place.state}</span>
            <div className="place-actions">
              <OfficialCheck record={place} />
              <a href={place.officialUrl} target="_blank" rel="noreferrer">Website <ExternalLink size={12} /></a>
            </div>
          </article>
        ))}
      </div>
      {places.length > SHOWN && <p className="area-note">Showing the nearest {SHOWN} of {places.length}. Choose a shorter distance to narrow the list.</p>}
    </section>
  );
}
