// PARTNER-SIGNUP-1 - partners who hand out the Setup Pack: add them, set the offer, copy each one's link.
import { useCallback, useEffect, useState } from "react";
import { getHotelPartners, addHotelPartner, saveHotelPartnerTerms, setHotelPartnerActive } from "../../services/superadmin.service";
import { ds } from "../../utils/ds";

const card = { background: "#FFFFFF", border: "1px solid #E1E5EC", borderRadius: 12, padding: "18px 20px", marginBottom: 16 };
const field = { minHeight: 36, padding: "6px 10px", background: "#FFFFFF", color: "#1B1F28", border: "1px solid #E1E5EC", borderRadius: 7, fontSize: 13, fontFamily: ds.fontDm, boxSizing: "border-box", width: "100%" };
const lab = { display: "block", fontSize: 12, color: "#5B6270", marginBottom: 4 };
const btn = { background: ds.teal, color: "white", border: "none", borderRadius: 7, padding: "8px 16px", fontSize: 13, fontWeight: 600, cursor: "pointer", minHeight: 36 };
const plain = { ...btn, background: "#FFFFFF", color: ds.teal, border: "1px solid #E1E5EC" };
const errText = (e) => {
  const d = e?.response?.data?.detail;
  if (typeof d === "string") return d;
  if (d?.message) return d.message;
  return "Something went wrong. Please try again.";
};
const TERMS = [["partner_discount_pct", "Hotel discount on first payment, %"], ["partner_first_pct", "Partner share of first payment, %"], ["partner_later_pct", "Partner share of later payments, %"]];
const EMPTY = { name: "", code: "", kind: "", phone: "", email: "" };
const NEW = [["name", "Partner name"], ["code", "Code (3 to 12 letters or numbers)"], ["kind", "What they sell"], ["phone", "Phone"], ["email", "Email"]];

export default function HotelPartnersCard() {
  const [data, setData] = useState(null);
  const [terms, setTerms] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => getHotelPartners().then((d) => { setData(d); setTerms(d.terms); }).catch((e) => setMsg(errText(e))), []);
  useEffect(() => { load(); }, [load]);
  const run = async (work, done) => {
    setBusy(true); setMsg("");
    try { await work(); setMsg(done); await load(); } catch (e) { setMsg(errText(e)); } finally { setBusy(false); }
  };
  const link = (code) => `${window.location.origin}/go/${code}`;
  const copy = async (code) => {
    try { await navigator.clipboard.writeText(link(code)); setMsg("Link copied."); } catch { setMsg(link(code)); }
  };
  if (!data) return <div style={{ ...card, color: "#5B6270", fontSize: 13 }}>{msg || "Loading partners…"}</div>;
  return (
    <div style={card}>
      <div style={{ color: "#1B1F28", fontWeight: 600, marginBottom: 4 }}>Partners (Setup Pack)</div>
      <p style={{ color: "#5B6270", fontSize: 12.5, margin: "0 0 12px" }}>Each partner gets a link and code. A hotel that signs up with it gets the discount on its first payment.</p>
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "flex-end" }}>
        {TERMS.map(([k, text]) => (
          <div key={k}><label style={lab} htmlFor={k}>{text}</label>
            <input id={k} type="number" min="0" max="50" style={{ ...field, width: 120 }} value={terms[k]} onChange={(e) => setTerms({ ...terms, [k]: e.target.value === "" ? "" : Number(e.target.value) })} /></div>
        ))}
        <button type="button" disabled={busy || TERMS.some(([k]) => terms[k] === "")} style={btn} onClick={() => run(() => saveHotelPartnerTerms(terms), "Offer saved.")}>Save offer</button>
      </div>

      <div style={{ color: "#1B1F28", fontWeight: 600, fontSize: 13.5, margin: "18px 0 8px" }}>Add a partner</div>
      <form onSubmit={(e) => { e.preventDefault(); run(async () => { await addHotelPartner(form); setForm(EMPTY); }, "Partner added."); }}
        style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
        {NEW.map(([k, text]) => (
          <div key={k} style={{ flex: "1 1 150px" }}><label style={lab} htmlFor={`partner-${k}`}>{text}</label>
            <input id={`partner-${k}`} style={field} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></div>
        ))}
        <button type="submit" disabled={busy} style={btn}>Add partner</button>
      </form>
      <div role="status" style={{ color: "#1B1F28", fontSize: 13, minHeight: 18, marginTop: 8, overflowWrap: "anywhere" }}>{msg}</div>

      {!data.partners.length && <div style={{ color: "#5B6270", fontSize: 13 }}>No partners yet.</div>}
      {data.partners.map((p) => (
        <div key={p.id} style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", borderTop: "1px solid #E1E5EC", padding: "10px 0" }}>
          <div style={{ flex: "1 1 260px", fontSize: 13, color: "#1B1F28" }}>
            <strong>{p.name}</strong> · {p.code}{p.active ? "" : " · switched off"}
            <div style={{ color: "#5B6270" }}>{[p.kind, p.phone, p.email].filter(Boolean).join(" · ")}</div>
            <div style={{ color: "#5B6270" }}>{p.signups} sign-up{p.signups === 1 ? "" : "s"}, {p.paying} paying</div>
          </div>
          <button type="button" style={plain} onClick={() => copy(p.code)}>Copy link</button>
          <button type="button" disabled={busy} style={plain} onClick={() => run(() => setHotelPartnerActive(p.id, !p.active), p.active ? "Partner switched off." : "Partner switched on.")}>{p.active ? "Switch off" : "Switch on"}</button>
        </div>
      ))}
    </div>
  );
}
