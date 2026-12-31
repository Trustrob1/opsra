// PARTNER-SIGNUP-2 - one hotel's consultant: choose, send the introduction, record how far the setup has got.
import { useState } from "react";
import { introduceConsultant, setSetupStatus } from "../../services/superadmin.service";
import { ds } from "../../utils/ds";

const field = { minHeight: 36, padding: "6px 10px", background: "#FFFFFF", color: "#1B1F28", border: "1px solid #E1E5EC", borderRadius: 7, fontSize: 13, fontFamily: ds.fontDm, maxWidth: "100%" };
const btn = { background: ds.teal, color: "white", border: "none", borderRadius: 7, padding: "8px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer", minHeight: 36 };
const STEPS = [["not_connected", "Not connected"], ["connected", "Connected"], ["price_agreed", "Price agreed"], ["done", "Setup done"]];
const errText = (e) => e?.response?.data?.detail?.message || "Something went wrong. Please try again.";

export default function ConsultantSetup({ hotel, consultants, onChange }) {
  const [chosen, setChosen] = useState(hotel.consultant_id || "");
  const [link, setLink] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const usable = consultants.filter((c) => c.active && (c.available || c.id === hotel.consultant_id));
  const status = hotel.setup_status || "not_connected";

  const send = async () => {
    setBusy(true); setMsg(""); setLink("");
    try {
      const res = await introduceConsultant(hotel.org_id, chosen);
      setLink(res.whatsapp_link);
      setMsg(res.emailed ? "The owner has been emailed." : "The email to the owner did not send. Please contact them yourself.");
      await onChange();
    } catch (e) { setMsg(errText(e)); } finally { setBusy(false); }
  };
  const mark = async (next) => {
    if (next === "done" && !window.confirm(`Mark setup done for ${hotel.name}? This starts its free trial if it is approved, and cannot be undone.`)) return;
    setBusy(true); setMsg("");
    try { await setSetupStatus(hotel.org_id, next); await onChange(); } catch (e) { setMsg(errText(e)); } finally { setBusy(false); }
  };

  return (
    <div style={{ flex: "1 1 100%", background: "#F6F7FA", borderRadius: 9, padding: "10px 12px", fontSize: 13, color: "#1B1F28" }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <label htmlFor={`consultant-${hotel.org_id}`}>Consultant</label>
        <select id={`consultant-${hotel.org_id}`} style={field} value={chosen} onChange={(e) => setChosen(e.target.value)}>
          <option value="">Choose an available consultant</option>
          {usable.map((c) => <option key={c.id} value={c.id}>{c.name}{c.areas ? ` · ${c.areas}` : ""}</option>)}
        </select>
        <button type="button" style={btn} disabled={busy || !chosen} onClick={send}>Send introduction</button>
        {link && <a href={link} target="_blank" rel="noopener noreferrer" style={{ color: ds.teal, fontWeight: 600 }}>Open WhatsApp to the consultant</a>}
      </div>
      <div role="group" aria-label="Setup status" style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
        {STEPS.map(([value, text]) => (
          <button key={value} type="button" aria-pressed={status === value} disabled={busy || status === value || (value !== "not_connected" && !hotel.consultant_id)} onClick={() => mark(value)}
            style={{ minHeight: 34, padding: "0 12px", borderRadius: 999, fontSize: 12.5, fontFamily: ds.fontDm, cursor: "pointer", border: `1px solid ${status === value ? ds.teal : "#E1E5EC"}`, background: status === value ? ds.mint : "#FFFFFF", color: "#1B1F28", fontWeight: status === value ? 700 : 500 }}>{text}</button>
        ))}
      </div>
      {msg && <div role="status" style={{ marginTop: 6 }}>{msg}</div>}
    </div>
  );
}
