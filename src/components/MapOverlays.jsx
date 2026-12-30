import { useEffect, useState } from "react";
import { CircleMarker, Popup, useMapEvents } from "react-leaflet";
import { EV_MINIMUM_ZOOM, gridBounds, LAYER_SOURCES } from "../lib/mapLayers.js";

async function loadLayer(query, signal) {
  const response = await fetch(`/api/map-layers?${query}`, { signal });
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("Unavailable");
  return response.json();
}

const EMPTY = { status: "idle", records: [] };

function useLayer(query) {
  const [layer, setLayer] = useState(EMPTY);
  useEffect(() => {
    if (!query) {
      setLayer(EMPTY);
      return undefined;
    }
    const controller = new AbortController();
    setLayer((current) => ({ ...current, status: "loading" }));
    // A short wait keeps panning from requesting every view on the way.
    const timer = window.setTimeout(() => {
      loadLayer(query, controller.signal)
        .then((payload) => setLayer({ ...payload, status: "ready" }))
        .catch(() => { if (!controller.signal.aborted) setLayer({ status: "error", records: [] }); });
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query]);
  return layer;
}

export function MapOverlays({ showFires, showChargers, onStatus }) {
  const map = useMapEvents({ moveend: () => setView(readView(map)) });
  const [view, setView] = useState(() => readView(map));
  const zoomedIn = view.zoom >= EV_MINIMUM_ZOOM;
  const fires = useLayer(showFires ? "layer=fires" : "");
  const chargers = useLayer(showChargers && zoomedIn ? `layer=ev&bounds=${view.bounds}` : "");

  useEffect(() => {
    onStatus({ fires: { ...fires, count: fires.records.length }, chargers: { ...chargers, count: chargers.records.length, zoomedIn } });
  }, [chargers, fires, onStatus, zoomedIn]);

  return (
    <>
      {showFires && fires.records.map((fire) => (
        <CircleMarker key={fire.id} center={[fire.latitude, fire.longitude]} radius={Math.min(5 + Math.log10(Math.max(fire.hectares || 1, 1)) * 2, 15)} pathOptions={{ color: "#ff5a36", fillColor: "#ff5a36", fillOpacity: 0.35, weight: 2 }}>
          <Popup>
            <div className="map-popup">
              <strong>{fire.name}</strong>
              <span>{[fire.region, fire.source].filter(Boolean).join(" · ")}</span>
              <p>{[fire.hectares === null ? "Size not reported" : `${Math.max(1, Math.round(fire.hectares)).toLocaleString()} ha`, fire.status, fire.updated && !fire.status.includes(fire.updated) ? `updated ${fire.updated}` : ""].filter(Boolean).join(" · ")}</p>
              {fire.url && <div><a href={fire.url} target="_blank" rel="noreferrer">Official details</a></div>}
            </div>
          </Popup>
        </CircleMarker>
      ))}
      {showChargers && zoomedIn && chargers.records.map((station) => (
        <CircleMarker key={station.id} center={[station.latitude, station.longitude]} radius={4} pathOptions={{ color: "#0d1411", fillColor: "#e6d84a", fillOpacity: 0.95, weight: 1 }}>
          <Popup>
            <div className="map-popup">
              <strong>{station.name}</strong>
              <span>{station.region}</span>
              <p>{[station.fastPorts ? `${station.fastPorts} fast` : "", station.level2Ports ? `${station.level2Ports} Level 2` : ""].filter(Boolean).join(" · ") || "Port count not reported"}{station.hours ? ` · ${station.hours}` : ""}</p>
            </div>
          </Popup>
        </CircleMarker>
      ))}
    </>
  );
}

function readView(map) {
  const bounds = map.getBounds();
  const { west, south, east, north } = gridBounds({ west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth() });
  return { zoom: map.getZoom(), bounds: [west, south, east, north].join(",") };
}

function fireText(layer) {
  if (!layer || layer.status === "idle" || layer.status === "loading") return "Loading wildfires…";
  if (layer.status === "error") return "Wildfires didn't load. Turn the layer off and on to retry.";
  const missing = layer.missing?.length ? ` Not loaded: ${layer.missing.join(", ")}.` : "";
  return `${layer.count.toLocaleString()} active wildfires reported.${missing} Don't use this map for safety decisions; follow local orders.`;
}

function chargerText(layer) {
  if (!layer?.zoomedIn) return "Zoom in to see charging stations.";
  if (layer.status === "idle" || layer.status === "loading") return "Loading charging stations…";
  if (layer.status === "error") return "Charging stations didn't load. Move the map to retry.";
  return `${layer.count.toLocaleString()} public U.S. charging stations${layer.limited ? ", fastest first. Zoom in for the rest" : ""}. Canadian stations aren't included.`;
}

export function OverlayNotes({ showFires, showChargers, status }) {
  if (!showFires && !showChargers) return null;
  const notes = [showFires && ["fires", fireText(status.fires)], showChargers && ["ev", chargerText(status.chargers)]].filter(Boolean);
  return (
    <div className="overlay-notes" role="status">
      {notes.map(([kind, text]) => (
        <p key={kind}>
          <span className={kind} /> {text}
          <small>Source: {LAYER_SOURCES[kind].map((source, index) => <span key={source.url}>{index > 0 && "; "}<a href={source.url} target="_blank" rel="noreferrer">{source.label}</a></span>)}</small>
        </p>
      ))}
    </div>
  );
}
