import { useEffect, useMemo, useState } from "react";
import { Bell, Check, ExternalLink, MapPin } from "lucide-react";
import { CANADIAN_PROVINCES, nearPlace } from "../lib/nearby.js";
import { officialCheck } from "../lib/officialBooking.js";
import { OfficialCheck } from "./OfficialCheck.jsx";
import { AREAS, areaBySlug, campgroundsNear, RADIUS_MILES } from "../lib/areas.js";

function toRecord(record) {
  return {
    id: `place-${record.source || "directory"}-${record.id}`,
    name: record.name,
    park: record.parent || record.organization || "Public campground",
    organization: record.organization || "",
    state: record.state || record.province || "",
    source: record.source || "federal",
    latitude: Number(record.latitude),
    longitude: Number(record.longitude),
    bookingUrl: record.officialUrl || record.sourceUrl || "",
  };
}

async function loadRegion([country, region], signal) {
  const response = await fetch(`/api/map-campgrounds?country=${country}&region=${region}`, { signal });
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("Unavailable");
  const payload = await response.json();
  return { records: (payload.facilities || []).map((record) => toRecord({ ...record, state: record.state || region })), partial: Boolean(payload.warnings?.length) };
}

function AreaIndex({ openArea }) {
  const groups = [["Canada", (area) => area.regions[0][0] === "CA"], ["United States", (area) => area.regions[0][0] === "US"]];
  return (
    <main className="area-page">
      <div className="page-heading">
        <h1>Camping by area</h1>
        <p>Pick a destination to see the public campgrounds around it.</p>
      </div>
      {groups.map(([label, belongs]) => (
        <section key={label}>
          <h2>{label}</h2>
          <div className="area-grid">
            {AREAS.filter(belongs).map((area) => (
              <a key={area.slug} href={`/near/${area.slug}`} onClick={(event) => { event.preventDefault(); openArea(area.slug); }}>
                <strong>{area.name.replace(/^the /, "")}</strong>
                <span>{area.regions.map(([, region]) => region).join(" · ")}</span>
              </a>
            ))}
          </div>
        </section>
      ))}
    </main>
  );
}

export function AreaView({ slug, openArea, createWatch, watches, searchRegion, searchNear, feedOn }) {
  const area = areaBySlug(slug);
  const [state, setState] = useState({ status: "loading", records: [], missing: false });

  useEffect(() => {
    document.title = area ? `Camping near ${area.name} — OpenCamp` : "Camping by area — OpenCamp";
    if (!area) return undefined;
    const controller = new AbortController();
    setState({ status: "loading", records: [], missing: false });
    Promise.allSettled(area.regions.map((region) => loadRegion(region, controller.signal))).then((settled) => {
      if (controller.signal.aborted) return;
      const loaded = settled.filter((result) => result.status === "fulfilled").map((result) => result.value);
      const unique = new Map(loaded.flatMap((result) => result.records).map((record) => [record.id, record]));
      setState({
        status: loaded.length ? "ready" : "error",
        records: [...unique.values()],
        missing: loaded.length < settled.length || loaded.some((result) => result.partial),
      });
    });
    return () => controller.abort();
  }, [area]);

  const nearby = useMemo(() => (area ? campgroundsNear(area, state.records) : []), [area, state.records]);
  if (!area) return <AreaIndex openArea={openArea} />;

  return (
    <main className="area-page">
      <div className="page-heading">
        <button className="link-button" onClick={() => openArea("")}>All areas</button>
        <h1>Camping near {area.name}</h1>
        <p>{area.about}</p>
        <div className="area-actions">
          {nearPlace(area.slug) && <button className="button secondary small" onClick={() => searchNear(area.slug)}>{feedOn ? "See openings" : "Check official sites"} near {area.name}</button>}
          {area.regions.filter(([country]) => country === "US").map(([, region]) => <button className="button secondary small" key={region} onClick={() => searchRegion(region)}>Check open sites in {region}</button>)}
        </div>
      </div>
      <h2>{state.status === "loading" ? "Loading campgrounds…" : state.status === "error" ? "The campground directory didn't load" : `${nearby.length} campgrounds within ${RADIUS_MILES} miles`}</h2>
      {state.status === "error" && <p className="area-note">Reload the page to try again.</p>}
      {state.status === "ready" && (
        <p className="area-note">
          These are places from Recreation.gov, Parks Canada and BC Parks, not live openings. Distances are straight lines.
          {state.missing && " One of these sources didn't fully load, so some campgrounds are missing."}
        </p>
      )}
      {state.status === "ready" && !nearby.length && <p className="area-note">Try the <a href="/directory">directory</a>, which also lists some state and provincial parks.</p>}
      <div className="place-list">
        {nearby.slice(0, 80).map((record) => {
          const watched = watches.some((watch) => watch.id === record.id);
          return (
            <article className="camp-card place-card" key={record.id}>
              <div>
                <h3>{record.name}</h3>
                <p>{record.park}</p>
                <span className="place-unknown"><MapPin size={12} /> {Math.max(1, Math.round(record.distance))} mi away</span>
              </div>
              <span className="state-chip">{record.state}</span>
              <div className="place-actions">
                {CANADIAN_PROVINCES.has(record.state) && <OfficialCheck record={record} />}
                {record.bookingUrl && officialCheck(record)?.url !== record.bookingUrl && <a href={record.bookingUrl} target="_blank" rel="noreferrer">Official page <ExternalLink size={12} /></a>}
                {!CANADIAN_PROVINCES.has(record.state) && <button className="place-watch" onClick={() => createWatch({ ...record, region: record.state })} disabled={watched}>
                  {watched ? <><Check size={13} /> Watching</> : <><Bell size={13} /> Watch</>}
                </button>}
              </div>
            </article>
          );
        })}
      </div>
      {nearby.length > 80 && <p className="area-note">Showing the nearest 80 of {nearby.length}.</p>}
    </main>
  );
}
