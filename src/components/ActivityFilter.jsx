import { useCallback, useEffect, useState } from "react";
import { ACTIVITIES, activityMatch } from "../lib/activities.js";

/** Loads which U.S. federal campgrounds in one state list each activity. */
export function useActivityFilter(activity, state, isUsState) {
  const [data, setData] = useState({ status: "idle", state: "", facilities: {} });
  useEffect(() => {
    if (!activity || !isUsState) return undefined;
    const controller = new AbortController();
    setData({ status: "loading", state, facilities: {} });
    fetch(`/api/activities?state=${encodeURIComponent(state)}`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("Unavailable");
        return response.json();
      })
      .then((payload) => setData({ status: "ready", state, facilities: payload.facilities || {} }))
      .catch(() => { if (!controller.signal.aborted) setData({ status: "error", state, facilities: {} }); });
    return () => controller.abort();
  }, [Boolean(activity), isUsState, state]);

  const ready = Boolean(activity) && isUsState && data.status === "ready" && data.state === state;
  const match = useCallback((record) => (activity ? activityMatch(record, activity, ready ? data.facilities : null) : "yes"), [activity, data.facilities, ready]);
  const status = !activity ? "off" : !isUsState ? (state === "All states" ? "needs-state" : "not-published") : ready ? "ready" : data.status === "error" ? "error" : "loading";
  return { match, status };
}

export function ActivitySelect({ value, onChange }) {
  return (
    <label>Activity
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Any activity</option>
        {ACTIVITIES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </label>
  );
}

export function activityNote(activity, status, unknown = 0) {
  if (status === "off") return "";
  const label = (ACTIVITIES.find(([key]) => key === activity)?.[1] || "This activity").toLowerCase();
  if (status === "needs-state") return "Choose a U.S. state to filter by activity. Until then, every campground is shown.";
  if (status === "not-published") return "Activities are only published for U.S. federal campgrounds, so every campground here is shown.";
  if (status === "loading") return "Loading activities…";
  if (status === "error") return "Activities didn't load, so every campground is shown.";
  return `Federal campgrounds are filtered to ${label}.${unknown ? ` ${unknown.toLocaleString()} others are still shown because their activities aren't published.` : ""}`;
}

