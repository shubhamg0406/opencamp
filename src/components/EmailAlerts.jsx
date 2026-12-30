import { useCallback, useEffect, useState } from "react";
import { ExternalLink, Mail } from "lucide-react";
import { alertTarget, describeAlertDelay, emailAlertSupport } from "../lib/emailAlerts.js";

export async function postAlert(body) {
  let response;
  try {
    response = await fetch("/api/alerts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new Error("Email alerts can't be reached right now. Try again shortly.");
  }
  if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("Email alerts aren't set up on this copy of OpenCamp.");
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "That didn't work. Try again shortly.");
  return result;
}

/** Reads the private part of an emailed link. It sits after "#", so it is never sent to a server log. */
export function readEmailLink(hash = "") {
  const match = String(hash).match(/^#(confirm|manage|stop)=([\w.-]+)$/);
  return match ? { action: match[1], token: match[2] } : { action: "", token: "" };
}

export function requestEmailAlert(watch, email, website = "") {
  return postAlert({
    action: "subscribe",
    email,
    website,
    ...alertTarget(watch),
    dateFrom: watch.dateFrom,
    dateTo: watch.dateTo,
    nights: Number(watch.nights) || 1,
    minimumSites: Number(watch.minimumSites) || 1,
    flexible: Boolean(watch.flexible),
    weekendsOnly: Boolean(watch.weekendsOnly),
    siteType: watch.siteType || "Any site",
  });
}

export function WatchEmailForm({ watch, alerts }) {
  const [email, setEmail] = useState("");
  const [website, setWebsite] = useState("");
  const [state, setState] = useState({ status: "idle", message: "" });
  if (!alerts?.enabled) return null;

  const support = emailAlertSupport({ ...alertTarget(watch), kind: watch.kind, siteType: watch.siteType });
  if (!support.supported) return <p className="watch-email-note">{support.reason}</p>;
  if (!watch.dateFrom || !watch.dateTo) return <p className="watch-email-note">Add dates to this watch to get emails about it.</p>;
  if (state.status === "sent") return <p className="watch-email-note" role="status">{state.message}</p>;

  return (
    <form
      className="watch-email-form"
      onSubmit={async (event) => {
        event.preventDefault();
        setState({ status: "sending", message: "" });
        try {
          const result = await requestEmailAlert(watch, email.trim(), website);
          setState({ status: "sent", message: result.message });
        } catch (error) {
          setState({ status: "error", message: error.message });
        }
      }}
    >
      <label>Email me when a site opens
        <input type="email" required maxLength={254} autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} />
      </label>
      <input className="visually-hidden" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" value={website} onChange={(event) => setWebsite(event.target.value)} />
      <button type="submit" disabled={state.status === "sending"}>{state.status === "sending" ? "Sending…" : "Send confirmation"}</button>
      {state.message && <span role="alert">{state.message}</span>}
    </form>
  );
}

export function EmailDeliveryNote({ alerts, openEmailAlerts }) {
  if (!alerts?.enabled) return <p>Keep OpenCamp open for five-minute rescans and browser notifications. Email alerts aren't set up on this copy.</p>;
  return (
    <p>
      {describeAlertDelay(alerts)}{alerts.ownerOnly ? " This copy can only email its owner." : ""}{" "}
      <button type="button" className="link-button" onClick={openEmailAlerts}>Manage email alerts</button>
    </p>
  );
}

function stayText(watch) {
  const sites = `${watch.minimumSites}+ ${watch.minimumSites === 1 ? "site" : "sites"}`;
  const nights = `${watch.nights} ${watch.nights === 1 ? "night" : "nights"}`;
  return `${watch.flexible ? `Any ${nights} from ${watch.dateFrom} to ${watch.dateTo}` : `${watch.dateFrom} to ${watch.dateTo}`} · ${sites} · ${watch.siteType}${watch.weekendsOnly ? " · Friday arrivals" : ""}`;
}

function RequestLink() {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  return (
    <form
      className="email-panel"
      onSubmit={async (event) => {
        event.preventDefault();
        setMessage("Sending…");
        try {
          setMessage((await postAlert({ action: "send-link", email: email.trim() })).message);
        } catch (error) {
          setMessage(error.message);
        }
      }}
    >
      <h2>Get your private link</h2>
      <p>Enter the address your alerts go to. The link lets you see and remove them.</p>
      <div className="email-row">
        <input type="email" required aria-label="Email address" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} />
        <button className="button primary small" type="submit">Email my link</button>
      </div>
      {message && <p role="status">{message}</p>}
    </form>
  );
}

function ConfirmAlert({ token }) {
  const [state, setState] = useState({ status: "idle", message: "" });
  if (state.status === "done") return <section className="email-panel" role="status"><h2>Alert confirmed</h2><p>{state.message}</p></section>;
  return (
    <section className="email-panel">
      <h2>Confirm this alert</h2>
      <p>OpenCamp will email you when a site changes from full to open.</p>
      <button
        className="button primary"
        disabled={state.status === "working"}
        onClick={async () => {
          setState({ status: "working", message: "" });
          try {
            const result = await postAlert({ action: "confirm", token });
            setState({ status: "done", message: `You'll get an email when a site opens at ${result.name || "this campground"}. The next check records what's open now, and only later changes send an email.` });
          } catch (error) {
            setState({ status: "error", message: error.message });
          }
        }}
      >Confirm alert</button>
      {state.message && <p role="alert">{state.message}</p>}
    </section>
  );
}

function StopAlerts({ token }) {
  const [block, setBlock] = useState(false);
  const [message, setMessage] = useState("");
  const [done, setDone] = useState(false);
  if (done) return <section className="email-panel" role="status"><h2>Emails stopped</h2><p>All alerts for this address have been deleted.</p></section>;
  return (
    <section className="email-panel">
      <h2>Stop all emails</h2>
      <p>This deletes every alert for your address.</p>
      <label className="check-row"><input type="checkbox" checked={block} onChange={(event) => setBlock(event.target.checked)} /> <span>Also refuse new alert requests for this address for one year</span></label>
      <button
        className="button primary"
        onClick={async () => {
          try {
            await postAlert({ action: "stop", token, block });
            setDone(true);
          } catch (error) {
            setMessage(error.message);
          }
        }}
      >Stop all emails</button>
      {message && <p role="alert">{message}</p>}
    </section>
  );
}

function ManageAlerts({ token }) {
  const [state, setState] = useState({ status: "loading", watches: [], message: "" });
  const load = useCallback(async (extra = {}) => {
    try {
      const result = await postAlert({ action: "manage", token, ...extra });
      setState({ status: "ready", watches: result.watches, message: "" });
    } catch (error) {
      setState((current) => ({ ...current, status: current.status === "loading" ? "error" : current.status, message: error.message }));
    }
  }, [token]);
  useEffect(() => { load(); }, [load]);

  if (state.status === "loading") return <p className="area-note">Loading your alerts…</p>;
  if (state.status === "error") return <><p className="area-note" role="alert">{state.message}</p><RequestLink /></>;
  return (
    <section>
      <h2>{state.watches.length ? "Your email alerts" : "You have no email alerts"}</h2>
      {state.message && <p role="alert">{state.message}</p>}
      {state.watches.map((watch) => (
        <article className="email-panel email-watch" key={watch.id}>
          <div>
            <strong>{watch.name}</strong>
            <p>{stayText(watch)}</p>
            <p>{watch.checkedAt ? `Checked ${new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(watch.checkedAt))}: ${watch.openCount ? "open now" : "full"}` : "Waiting for its first check"}</p>
          </div>
          <a href={watch.bookingUrl} target="_blank" rel="noreferrer">Official page <ExternalLink size={12} /></a>
          <button onClick={() => load({ remove: watch.id })} aria-label={`Remove ${watch.name}`}>Remove</button>
        </article>
      ))}
    </section>
  );
}

export function EmailAlertsView({ link, alerts }) {
  useEffect(() => { document.title = "Email alerts — OpenCamp"; }, []);
  return (
    <main className="area-page">
      <div className="page-heading">
        <h1><Mail size={26} /> Email alerts</h1>
        {alerts?.enabled && <p>{describeAlertDelay(alerts)}</p>}
      </div>
      {link.action === "confirm" ? <ConfirmAlert token={link.token} />
        : link.action === "stop" ? <StopAlerts token={link.token} />
          : link.action === "manage" ? <ManageAlerts token={link.token} />
            : alerts?.enabled ? <RequestLink /> : <p className="area-note">Email alerts aren't set up on this copy of OpenCamp.</p>}
    </main>
  );
}
