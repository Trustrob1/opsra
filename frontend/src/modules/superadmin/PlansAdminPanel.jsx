// frontend/src/modules/superadmin/PlansAdminPanel.jsx
// ACCOUNT-PLANS AP-3 — superadmin view of every business's own plan: who is on what, the enforcement switch,
// and staff actions (give a plan, pause / resume / cancel). Rendered inside HealthDashboard (same superadmin login).
import { useCallback, useEffect, useState } from "react";
import { getPlanOrgs, grantOrgPlan, setOrgPlanStatus, setOrgEnforced, setOrgVertical } from "../../services/superadmin.service";
import { ds } from "../../utils/ds";
import WaSignupSettingsCard from "./WaSignupSettingsCard.jsx";
import ChatSignupSettingsCard from "./ChatSignupSettingsCard.jsx";   // WEB-ONLY-1b
import HotelSignupCard from "./HotelSignupCard.jsx"; // HOTEL-SIGNUP-1
import HotelPartnersCard from "./HotelPartnersCard.jsx";
import WaSetupRequestsCard from "./WaSetupRequestsCard.jsx";

const card = { background: "#FFFFFF", border: "1px solid #E1E5EC", borderRadius: 12, padding: "18px 20px", marginBottom: 16 };
const th = { textAlign: "left", fontSize: 11, fontWeight: 600, color: "#3C4352", textTransform: "uppercase", letterSpacing: "1px", padding: "6px 8px" };
const td = { fontSize: 13, color: "#5B6270", padding: "8px", borderTop: "1px solid #E1E5EC", verticalAlign: "middle" };
const btn = (on) => ({
  background: on ? ds.teal : "transparent", color: on ? "white" : "#3C4352", border: `1px solid ${on ? ds.teal : "#C9CFDA"}`,
  borderRadius: 7, padding: "6px 12px", fontSize: 12, fontWeight: 500, cursor: "pointer", fontFamily: ds.fontDm, minHeight: 32,
});
const field = {
  minHeight: 36, padding: "6px 10px", background: "#FFFFFF", color: "#1B1F28", border: "1px solid #E1E5EC",
  borderRadius: 7, fontSize: 13, fontFamily: ds.fontDm, boxSizing: "border-box",
};
const HOTEL_ADDONS = [["hotel_online_booking", "Online booking page"], ["hotel_housekeeping", "Housekeeping and mini-bar"], ["hotel_hr", "HR"], ["hotel_accounting", "Accounting"], ["hotel_chioma", "Chioma on WhatsApp"], ["hotel_extra_rooms", "10 extra rooms"], ["extra_rep", "Extra staff login"]];   // PLAN-HOTEL-1
const ADDON_NAME = Object.fromEntries(HOTEL_ADDONS);
const COUNTED = ["hotel_extra_rooms", "extra_rep"];
const TIERS = [["hotel_starter", "Hotel Starter (15 rooms)"], ["hotel_operations", "Hotel Operations (40 rooms)"], ["hotel_complete", "Hotel Complete (80 rooms)"], ["chioma", "Chioma (web chat only)"], ["automate", "Chat Basic (WhatsApp only)"], ["convert", "Growth"], ["grow", "Essential"], ["scale", "Scale"], ["capture", "Capture (website entry plan)"]];
const TIER_NAME = Object.fromEntries(TIERS.map(([k, l]) => [k, l.replace(/ \(.*\)$/, "")]));
const errText = (e) => {
  const d = e?.response?.data?.detail;
  if (typeof d === "string") return d;
  if (Array.isArray(d) && d[0]?.msg) return d[0].msg;
  return "Something went wrong. Please try again.";
};
const day = (v) => (v ? String(v).slice(0, 10) : "—");

function Row({ o, onChanged, onError }) {
  const [open, setOpen] = useState(false);
  const [tier, setTier] = useState(o.tier || "automate");
  const [until, setUntil] = useState("");
  const [source, setSource] = useState("staff");
  const [busy, setBusy] = useState(false);
  const [addon, setAddon] = useState(HOTEL_ADDONS[0][0]);
  const [qty, setQty] = useState(1);
  const giveAddon = () => run(() => grantOrgPlan(o.org_id, {
    kind: "addon", key: addon, source, until: until ? new Date(`${until}T23:59:59Z`).toISOString() : null,
    ...(COUNTED.includes(addon) ? { quantity: Math.max(1, parseInt(qty, 10) || 1) } : {}),
  }));
  const dropAddon = (id) => run(() => setOrgPlanStatus(o.org_id, { plan_id: id, action: "cancel" }));

  const run = async (fn) => {
    setBusy(true); onError("");
    try { await fn(); setOpen(false); await onChanged(); } catch (e) { onError(errText(e)); } finally { setBusy(false); }
  };
  const grant = () => run(() => grantOrgPlan(o.org_id, {
    kind: "tier", key: tier, source, until: until ? new Date(`${until}T23:59:59Z`).toISOString() : null,
  }));
  const act = (action) => run(() => setOrgPlanStatus(o.org_id, { plan_id: o.plan_id, action }));
  const flip = () => run(() => setOrgEnforced(o.org_id, !o.enforced));
  const isHotel = o.vertical === "hospitality";
  const flipKind = () => run(() => setOrgVertical(o.org_id, isHotel ? "general" : "hospitality"));   // HOSP-1
  const isLaundry = o.vertical === "laundry";   // LAUNDRY-1
  const flipLaundry = () => run(() => setOrgVertical(o.org_id, isLaundry ? "general" : "laundry"));

  return (
    <>
      <tr>
        <td style={td}>{o.name || o.slug}</td>
        <td style={td}>{isHotel ? "Hotel / shortlet" : isLaundry ? "Laundry" : "Standard"}</td>
        <td style={td}>{o.tier ? (TIER_NAME[o.tier] || o.tier) : "—"}</td>
        <td style={td}>{o.status || "—"}{o.source ? ` (${o.source})` : ""}</td>
        <td style={td}>{day(o.paid_until)}</td>
        <td style={td}>
          <button type="button" style={btn(o.enforced)} disabled={busy} onClick={flip}
            title="When on, the plan decides what this business can use">{o.enforced ? "On" : "Off"}</button>
        </td>
        <td style={td}><button type="button" style={btn(false)} onClick={() => setOpen(!open)}>{open ? "Close" : "Manage"}</button></td>
      </tr>
      {open && (
        <tr>
          <td style={{ ...td, background: "#FFFFFF" }} colSpan={7}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <select aria-label="Plan" style={field} value={tier} onChange={(e) => setTier(e.target.value)}>
                {TIERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
              <select aria-label="Source" style={field} value={source} onChange={(e) => setSource(e.target.value)}>
                <option value="staff">Given by staff</option><option value="grandfathered">Grandfathered</option>
              </select>
              <input aria-label="Ends on (blank = no end date)" type="date" style={field} value={until} onChange={(e) => setUntil(e.target.value)} />
              <button type="button" style={btn(true)} disabled={busy} onClick={grant}>Give this plan</button>
              <button type="button" style={btn(false)} disabled={busy} onClick={flipKind}
                title="Switches this business's menu between the standard app and the hotel and shortlets app">{isHotel ? "Switch to standard app" : "Switch to hotel and shortlets"}</button>
              <button type="button" style={btn(false)} disabled={busy} onClick={flipLaundry}>{isLaundry ? "Switch to standard app" : "Switch to laundry"}</button>
              {o.plan_id && (
                <>
                  <button type="button" style={btn(false)} disabled={busy} onClick={() => act("pause")}>Pause</button>
                  <button type="button" style={btn(false)} disabled={busy} onClick={() => act("resume")}>Resume</button>
                  <button type="button" style={btn(false)} disabled={busy} onClick={() => act("cancel")}>Cancel plan</button>
                </>
              )}
            </div>
            {isHotel && (
              <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid #E1E5EC" }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: "#3C4352", marginBottom: 8 }}>Add-ons</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <select aria-label="Add-on" style={{ ...field, color: "#1B1F28" }} value={addon} onChange={(e) => setAddon(e.target.value)}>
                    {HOTEL_ADDONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                  {COUNTED.includes(addon) && (
                    <input aria-label="How many" type="number" min="1" max="500" style={{ ...field, width: 80, color: "#1B1F28" }} value={qty} onChange={(e) => setQty(e.target.value)} />
                  )}
                  <button type="button" style={btn(true)} disabled={busy} onClick={giveAddon}>Give this add-on</button>
                </div>
                {(o.addon_rows || []).map((a) => (
                  <div key={a.id} style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 8 }}>
                    <span>{ADDON_NAME[a.key] || a.key}{COUNTED.includes(a.key) ? ` \u00d7 ${a.quantity}` : ""}</span>
                    <button type="button" style={btn(false)} disabled={busy} onClick={() => dropAddon(a.id)}>Remove</button>
                  </div>
                ))}
              </div>
            )}
            <div style={{ fontSize: 11, color: "#5B6270", marginTop: 8 }}>
              Leave the end date blank for no end date. Switching enforcement on makes the plan decide what this business can use; off puts it back exactly as before.
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

export default function PlansAdminPanel() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const load = useCallback(async () => {
    try { setData(await getPlanOrgs()); } catch (e) { setError(errText(e)); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!data) return <div style={{ color: "#5B6270", fontSize: 13 }}>{error || "Loading…"}</div>;
  const rows = data.orgs.filter((o) => `${o.name || ""} ${o.slug || ""}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div>
      {error && <div role="alert" style={{ ...card, color: "#B91C1C", padding: 12 }}>{error}</div>}
      <WaSetupRequestsCard />
      <WaSignupSettingsCard />
      <ChatSignupSettingsCard />
      <HotelSignupCard />
      <HotelPartnersCard />
      <div style={{ ...card, display: "flex", gap: 24, flexWrap: "wrap" }}>
        <div><div style={{ fontSize: 11, color: "#3C4352" }}>BUSINESSES</div><div style={{ fontSize: 20, color: '#1B1F28', fontWeight: 700 }}>{data.totals.businesses}</div></div>
        <div><div style={{ fontSize: 11, color: "#3C4352" }}>SWITCHED ON</div><div style={{ fontSize: 20, color: '#1B1F28', fontWeight: 700 }}>{data.totals.enforced}</div></div>
        <div><div style={{ fontSize: 11, color: "#3C4352" }}>MONTHLY VALUE (PAID)</div><div style={{ fontSize: 20, color: '#1B1F28', fontWeight: 700 }}>₦{Number(data.totals.monthly_value_ngn || 0).toLocaleString("en-NG")}</div></div>
      </div>
      <div style={card}>
        <input aria-label="Search businesses" placeholder="Search businesses" style={{ ...field, width: "100%", marginBottom: 10 }} value={q} onChange={(e) => setQ(e.target.value)} />
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={th}>Business</th><th style={th}>Kind</th><th style={th}>Plan</th><th style={th}>Status</th><th style={th}>Paid until</th><th style={th}>Enforced</th><th style={th} /></tr></thead>
            <tbody>{rows.map((o) => <Row key={o.org_id} o={o} onChanged={load} onError={setError} />)}</tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
