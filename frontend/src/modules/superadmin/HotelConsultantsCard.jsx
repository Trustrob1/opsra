// PARTNER-SIGNUP-2 - the independent consultants Opsra can connect a hotel to.
import { useState } from "react";
import { addConsultant, changeConsultant } from "../../services/superadmin.service";
import { ds } from "../../utils/ds";

const card = { background: "#FFFFFF", border: "1px solid #E1E5EC", borderRadius: 12, padding: "18px 20px", marginBottom: 16 };
const field = { minHeight: 36, padding: "6px 10px", background: "#FFFFFF", color: "#1B1F28", border: "1px solid #E1E5EC", borderRadius: 7, fontSize: 13, fontFamily: ds.fontDm, boxSizing: "border-box", width: "100%" };
const lab = { display: "block", fontSize: 12, color: "#5B6270", marginBottom: 4 };
const btn = { background: ds.teal, color: "white", border: "none", borderRadius: 7, padding: "8px 16px", fontSize: 13, fontWeight: 600, cursor: "pointer", minHeight: 36 };
const plain = { ...btn, background: "#FFFFFF", color: ds.teal, border: "1px solid #E1E5EC" };
const WORKS = { either: "Remote and on-site", remote: "Remote", onsite: "On-site" };
const EMPTY = { name: "", phone: "", areas: "", works: "either" };

export default function HotelConsultantsCard({ consultants, onChange }) {
  const [form, setForm] = useState(EMPTY);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (work, done) => {
    setBusy(true); setMsg("");
    try { await work(); setMsg(done); await onChange(); } catch (e) { setMsg(e?.response?.data?.detail?.message || "Something went wrong. Please try again."); } finally { setBusy(false); }
  };
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  return (
    <div style={card}>
      <div style={{ color: "#1B1F28", fontWeight: 600, marginBottom: 4 }}>Setup consultants</div>
      <p style={{ color: "#5B6270", fontSize: 12.5, margin: "0 0 12px" }}>Consultants are independent. They agree their rate with each hotel and are paid directly. Opsra only connects them.</p>
      <form onSubmit={(e) => { e.preventDefault(); run(async () => { await addConsultant(form); setForm(EMPTY); }, "Consultant added."); }}
        style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
        {[["name", "Name"], ["phone", "WhatsApp number"], ["areas", "Areas"]].map(([k, text]) => (
          <div key={k} style={{ flex: "1 1 160px" }}><label style={lab} htmlFor={`consultant-new-${k}`}>{text}</label>
            <input id={`consultant-new-${k}`} style={field} value={form[k]} onChange={set(k)} /></div>
        ))}
        <div style={{ flex: "1 1 160px" }}><label style={lab} htmlFor="consultant-new-works">Works</label>
          <select id="consultant-new-works" style={field} value={form.works} onChange={set("works")}>
            {Object.entries(WORKS).map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          </select></div>
        <button type="submit" disabled={busy} style={btn}>Add consultant</button>
      </form>
      <div role="status" style={{ color: "#1B1F28", fontSize: 13, minHeight: 18, marginTop: 8 }}>{msg}</div>
      {!consultants.length && <div style={{ color: "#5B6270", fontSize: 13 }}>No consultants yet.</div>}
      {consultants.map((c) => (
        <div key={c.id} style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", borderTop: "1px solid #E1E5EC", padding: "10px 0" }}>
          <div style={{ flex: "1 1 260px", fontSize: 13, color: "#1B1F28" }}>
            <strong>{c.name}</strong> · {c.phone}{c.active ? "" : " · removed"}
            <div style={{ color: "#5B6270" }}>{[c.areas, WORKS[c.works], `${c.setups} setup${c.setups === 1 ? "" : "s"} done`].filter(Boolean).join(" · ")}</div>
          </div>
          {c.active && <button type="button" disabled={busy} style={plain} onClick={() => run(() => changeConsultant(c.id, { available: !c.available }), "Updated.")}>{c.available ? "Available" : "Busy"}</button>}
          <button type="button" disabled={busy} style={plain} onClick={() => run(() => changeConsultant(c.id, { active: !c.active }), c.active ? "Consultant removed." : "Consultant restored.")}>{c.active ? "Remove" : "Restore"}</button>
        </div>
      ))}
    </div>
  );
}
