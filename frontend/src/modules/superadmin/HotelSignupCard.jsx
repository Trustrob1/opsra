// HOTEL-SIGNUP-1 - open or close the public hotel sign-up (/start/hotel), set the free trial length, and approve waiting hotels.
import { useCallback, useEffect, useState } from "react";
import { getHotelSignupSettings, saveHotelSignupSettings, getWaitingHotels, approveHotel, getConsultants, getHotelSetups } from "../../services/superadmin.service";
import ConsultantSetup from "./ConsultantSetup.jsx";             // PARTNER-SIGNUP-2
import HotelConsultantsCard from "./HotelConsultantsCard.jsx";
import { ds } from "../../utils/ds";

const card = { background: "#FFFFFF", border: "1px solid #E1E5EC", borderRadius: 12, padding: "18px 20px", marginBottom: 16 };
const field = { minHeight: 36, padding: "6px 10px", background: "#FFFFFF", color: '#1B1F28', border: "1px solid #E1E5EC", borderRadius: 7, fontSize: 13, fontFamily: ds.fontDm, boxSizing: "border-box", width: 120 };
const lab = { display: "block", fontSize: 12, color: "#5B6270", marginBottom: 4 };
const btn = { background: ds.teal, color: "white", border: "none", borderRadius: 7, padding: "8px 16px", fontSize: 13, fontWeight: 600, cursor: "pointer", minHeight: 36 };
const errText = (e) => {
  const d = e?.response?.data?.detail;
  if (typeof d === "string") return d;
  if (d?.message) return d.message;
  return "Something went wrong. Please try again.";
};
const PLAN = { hotel_starter: "Starter", hotel_operations: "Operations", hotel_complete: "Complete" };
const COUNTS = [["properties", "properties"], ["rooms", "rooms"], ["menu_items", "menu items"], ["stock_items", "stock items"], ["staff", "staff"]];

const MARK = { ok: ["#E5F4EA", "#1B7A43", "Passed"], fix: ["#FDE7E7", "#9B1C1C", "Must fix"], warn: ["#FFF1D6", "#8A5300", "Check this"], todo: ["#EEF0F4", "#5B6270", "Not done"] };

// HOTEL-CHECKS-1: the required checks, what is worth checking, and whether practice was done.
function Checks({ checks }) {
  if (!checks) return <div style={{ flex: "1 1 100%", fontSize: 12.5, color: "#9B1C1C" }}>The checks couldn't run. Press Check again.</div>;
  const rows = [
    ...checks.required.map((c) => [c.ok ? "ok" : "fix", c.title, c.detail]),
    ...checks.advice.filter((c) => !c.ok).map((c) => ["warn", c.title, c.detail]),
    [checks.practice.booking && checks.practice.order ? "ok" : "todo", "Practice booking and order",
      `Booking ${checks.practice.booking ? "done" : "not done"}, order ${checks.practice.order ? "done" : "not done"}`],
  ];
  return (
    <details style={{ flex: "1 1 100%" }} open={!checks.ok}>
      <summary style={{ cursor: "pointer", fontSize: 13, color: "#1B1F28", minHeight: 32 }}>
        {checks.ok ? "All required checks passed" : `${checks.must_fix} required check${checks.must_fix === 1 ? "" : "s"} failed. Approve opens when they pass.`}
      </summary>
      {rows.map(([kind, title, detail]) => (
        <div key={title} style={{ display: "flex", gap: 10, justifyContent: "space-between", alignItems: "center", padding: "7px 0", borderTop: "1px solid #EEF0F4" }}>
          <div style={{ minWidth: 0, fontSize: 13, color: "#1B1F28" }}><strong>{title}</strong>
            {detail && <div style={{ color: "#5B6270", fontSize: 12.5, overflowWrap: "anywhere" }}>{detail}</div>}</div>
          <span style={{ background: MARK[kind][0], color: MARK[kind][1], borderRadius: 999, padding: "3px 10px", fontSize: 12, fontWeight: 700, whiteSpace: "nowrap" }}>{MARK[kind][2]}</span>
        </div>))}
    </details>
  );
}

export default function HotelSignupCard() {
  const [s, setS] = useState(null);
  const [list, setList] = useState(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState("");
  const [consultants, setConsultants] = useState([]);
  const [setups, setSetups] = useState([]);
  const loadList = useCallback(() => Promise.all([
    getWaitingHotels().then(setList).catch((e) => setMsg(errText(e))),
    getConsultants().then(setConsultants).catch(() => setConsultants([])),
    getHotelSetups().then(setSetups).catch(() => setSetups([])),
  ]), []);
  useEffect(() => { getHotelSignupSettings().then(setS).catch((e) => setMsg(errText(e))); loadList(); }, [loadList]);
  if (!s) return <div style={{ ...card, color: "#5B6270", fontSize: 13 }}>{msg || "Loading…"}</div>;
  const num = (k) => (e) => setS({ ...s, [k]: e.target.value === "" ? "" : Number(e.target.value) });
  const save = async () => {
    if (s.trial_days === "" || s.daily_cap === "") { setMsg("Fill in both numbers."); return; }
    setBusy("save"); setMsg("");
    try { setS(await saveHotelSignupSettings(s)); setMsg("Saved."); } catch (e) { setMsg(errText(e)); } finally { setBusy(""); }
  };
  const approve = async (h) => {
    const starts = h.setup_choice === "consultant" && h.setup_status !== "done"
      ? `starts when setup is done, or in 30 days at the latest` : `starts now`;
    if (!window.confirm(`Approve ${h.name}? Daily work opens and its ${s.trial_days}-day free trial ${starts}.`)) return;
    setBusy(h.org_id); setMsg("");
    try { await approveHotel(h.org_id); setMsg(`${h.name} approved.`); await loadList(); } catch (e) { setMsg(errText(e)); } finally { setBusy(""); }
  };
  return (
    <>
    <div style={card}>
      <div style={{ color: '#1B1F28', fontWeight: 600, marginBottom: 4 }}>Hotel sign-ups (/start/hotel)</div>
      <p style={{ color: "#5B6270", fontSize: 12.5, margin: "0 0 12px" }}>A new hotel can only do set-up until you approve it. The free trial starts when you approve (for a consultant hotel, at "Setup done"). When it ends unpaid, the hotel is read-only.</p>
      <label style={{ display: "flex", gap: 8, alignItems: "center", color: '#1B1F28', fontSize: 13, marginBottom: 12 }}>
        <input type="checkbox" checked={!!s.is_open} onChange={(e) => setS({ ...s, is_open: e.target.checked })} /> Sign-up is open to the public
      </label>
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
        <div><label style={lab} htmlFor="hotel-trial">Free trial length, days (1–90)</label><input id="hotel-trial" type="number" min="1" max="90" style={field} value={s.trial_days} onChange={num("trial_days")} /></div>
        <div><label style={lab} htmlFor="hotel-cap">Most sign-ups a day</label><input id="hotel-cap" type="number" min="0" max="1000" style={field} value={s.daily_cap} onChange={num("daily_cap")} /></div>
      </div>
      <div style={{ marginTop: 14, display: "flex", gap: 12, alignItems: "center" }}>
        <button type="button" disabled={!!busy} onClick={save} style={btn}>{busy === "save" ? "Saving…" : "Save"}</button>
        {msg && <span role="status" style={{ color: "#1B1F28", fontSize: 13 }}>{msg}</span>}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, margin: "18px 0 6px" }}>
        <div style={{ color: '#1B1F28', fontWeight: 600, fontSize: 13.5 }}>Waiting for approval{list ? ` (${list.length})` : ""}</div>
        <button type="button" disabled={!!busy} onClick={loadList} style={{ ...btn, background: "#FFFFFF", color: ds.teal, border: "1px solid #E1E5EC" }}>Check again</button>
      </div>
      {list && !list.length && <div style={{ color: "#5B6270", fontSize: 13 }}>No hotels are waiting.</div>}
      {(list || []).map((h) => (
        <div key={h.org_id} style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", borderTop: "1px solid #E1E5EC", padding: "10px 0" }}>
          <div style={{ flex: "1 1 260px", fontSize: 13, color: "#1B1F28" }}>
            <strong>{h.name}</strong> · {PLAN[h.plan_key] || h.plan_key}
            <div style={{ color: "#5B6270" }}>{[h.owner, h.phone, h.email].filter(Boolean).join(" · ")}</div>
            {(h.partner || h.setup_choice) && <div style={{ color: "#8A5300" }}>
              {h.partner ? `Partner: ${h.partner}` : "No partner"} · {h.setup_choice === "consultant" ? `Wants a consultant · ${{ remote: "Remote", onsite: "On-site", either: "Remote or on-site" }[h.setup_mode] || ""} · ${h.area || ""}` : "Setting up alone"}
            </div>}
            <div style={{ color: "#5B6270" }}>Set up: {COUNTS.map(([k, w]) => `${h.setup?.[k] ?? "?"} ${w}`).join(", ")}</div>
          </div>
          <button type="button" disabled={!!busy || !h.checks?.ok} onClick={() => approve(h)} style={{ ...btn, ...(h.checks?.ok ? {} : { background: "#A9BEEA", cursor: "default" }) }}>{busy === h.org_id ? "Approving…" : "Approve"}</button>
          {h.setup_choice === "consultant" && h.setup_status !== "done" && <ConsultantSetup hotel={h} consultants={consultants} onChange={loadList} />}
          <Checks checks={h.checks} />
        </div>
      ))}
      {!!setups.length && <>
        <div style={{ color: "#1B1F28", fontWeight: 600, fontSize: 13.5, margin: "18px 0 6px" }}>Approved, setup still going ({setups.length})</div>
        {setups.map((h) => (
          <div key={h.org_id} style={{ display: "flex", gap: 8, flexWrap: "wrap", borderTop: "1px solid #E1E5EC", padding: "10px 0", fontSize: 13, color: "#1B1F28" }}>
            <div style={{ flex: "1 1 100%" }}><strong>{h.name}</strong> · {[h.owner, h.phone, h.area].filter(Boolean).join(" · ")}
              {h.trial_starts_by && <div style={{ color: "#5B6270" }}>Trial starts at "Setup done", and on {new Date(h.trial_starts_by).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} at the latest.</div>}</div>
            <ConsultantSetup hotel={h} consultants={consultants} onChange={loadList} />
          </div>
        ))}
      </>}
    </div>
    <HotelConsultantsCard consultants={consultants} onChange={loadList} />
    </>
  );
}
