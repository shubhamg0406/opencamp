import { createContext, useContext } from "react";
import { Bell, ExternalLink } from "lucide-react";
import { officialCheck, regionChecks } from "../lib/officialBooking.js";

/**
 * The dates and party size being planned, so every official link opens on the same stay. `later` means
 * the stay is further ahead than any list of openings, so the operator's site and its alert come first.
 */
export const StayContext = createContext({ stay: null, party: 0, later: false });

function AlertHelp({ check, open = false }) {
  if (!check.bookable) return null;
  if (!check.alert) return <p className="official-note">We couldn't confirm an official alert from {check.operator}.</p>;
  return (
    <details className="official-alert" open={open}>
      <summary><Bell size={13} /> Free alert from {check.operator}</summary>
      <p>{check.alert.steps} <a href={check.alert.source} target="_blank" rel="noreferrer">{new URL(check.alert.source).pathname === "/" ? "Booking site" : "How it works"}</a></p>
    </details>
  );
}

function CheckLink({ check, later }) {
  const label = !check.bookable ? "Official park information" : later && check.canAlert ? `Check dates and set ${check.alert.name === "availability notifications" ? "an alert" : check.alert.name}` : "Check official availability";
  return <a className="official-button" href={check.url} target="_blank" rel="noreferrer">{label} <ExternalLink size={12} /></a>;
}

/** The official search for one campground. `children` shows instead when its operator isn't known. */
export function OfficialCheck({ record, stay, children = null }) {
  const planned = useContext(StayContext);
  const check = officialCheck(record, { ...planned, ...(stay === undefined ? {} : { stay }) });
  if (!check) return children;
  return (
    <div className="official-check">
      <CheckLink check={check} later={planned.later && stay === undefined} />
      <p className="official-note">{check.note}</p>
      <AlertHelp check={check} />
    </div>
  );
}

/** The booking systems of one province or state, for people who start with dates instead of a campground. */
export function RegionChecks({ region, compact = false }) {
  const planned = useContext(StayContext);
  const checks = regionChecks(region, planned);
  return (
    <>
    {planned.later && !compact && <p className="later-note"><strong>These dates are more than two months away.</strong> {checks.some((check) => check.canAlert) ? "Check the official site now. If your park is full, set its free alert and it will tell you when a site opens." : "Check the official site for these dates."}</p>}
    <section className="province-checks" aria-label="Official booking sites">
      {checks.map((check) => (
        <div className="official-check" key={check.operator}>
          <strong>{check.operator}</strong>
          <CheckLink check={check} later={planned.later} />
          <p className="official-note">{check.note}</p>
          <AlertHelp check={check} open={planned.later && check.canAlert && !compact} />
        </div>
      ))}
    </section>
    </>
  );
}

export function useOfficialCheck(record) {
  return officialCheck(record, useContext(StayContext));
}
