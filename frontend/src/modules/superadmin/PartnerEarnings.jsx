// PARTNER-SIGNUP-3 - one partner's earnings: pick what is owed, download the list, record that it was paid.
import { useEffect, useState } from "react";
import { payHotelPartner } from "../../services/superadmin.service";
import PartnerStats from "./PartnerStats";
import { card, field, lab, dark, plain, muted, th, td, money, day, today, errText } from "./partnerKit";

const csvCell = (v) => { const s = String(v ?? ""); return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };

function downloadList(partner) {
  const rows = [["Date", "Hotel", "Hotel paid (NGN)", "Rate %", "Partner earns (NGN)", "Paid to partner on", "How"],
    ...partner.earnings.map((r) => [r.date, r.hotel, r.hotel_paid_kobo / 100, r.rate_pct, r.earned_kobo / 100, r.paid_on || "", r.method || ""])];
  const url = URL.createObjectURL(new Blob(["\ufeff" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n")], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `partner-${partner.code}-earnings.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function PayDialog({ partner, rows, onClose, onDone }) {
  const [paidOn, setPaidOn] = useState(today());
  const [method, setMethod] = useState("Bank transfer");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const total = rows.reduce((n, r) => n + r.earned_kobo, 0);
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  async function record(e) {
    e.preventDefault();
    setBusy(true); setErr("");
    try {
      await payHotelPartner(partner.id, { order_ids: rows.map((r) => r.order_id), paid_on: paidOn, method, note });
      await onDone(`${money(total)} recorded as paid to ${partner.name}.`);
    } catch (e2) { setErr(errText(e2)); setBusy(false); }
  }
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(10,12,16,0.55)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16, zIndex: 1000 }}>
      <form onSubmit={record} role="dialog" aria-modal="true" aria-label="Mark as paid" style={{ ...card, margin: 0, width: "100%", maxWidth: 400, padding: 24, maxHeight: "90vh", overflowY: "auto" }}>
        <div style={{ fontSize: 19, fontWeight: 700 }}>Mark as paid</div>
        <div style={{ ...muted, marginTop: 4 }}>{partner.name} · {rows.length} payment{rows.length === 1 ? "" : "s"}</div>
        <div style={{ fontSize: 34, fontWeight: 700, margin: "12px 0" }}>{money(total)}</div>
        <label style={{ ...lab, marginBottom: 12 }}>Date you paid<input type="date" required autoFocus max={today()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} style={field} /></label>
        <label style={{ ...lab, marginBottom: 12 }}>How you paid<input required maxLength={60} value={method} onChange={(e) => setMethod(e.target.value)} style={field} /></label>
        <label style={lab}>Reference or note (optional)<input maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} style={field} /></label>
        <p style={{ ...muted, margin: "12px 0" }}>This only records it. Send the money from your bank first.</p>
        {err && <div role="alert" style={{ color: "#B42318", fontSize: 13, marginBottom: 10 }}>{err}</div>}
        <button type="submit" disabled={busy} style={{ ...dark, width: "100%", minHeight: 48, marginBottom: 8 }}>{busy ? "Recording…" : "Record payment"}</button>
        <button type="button" onClick={onClose} style={{ ...plain, width: "100%" }}>Cancel</button>
      </form>
    </div>
  );
}

export default function PartnerEarnings({ partner, ready, onBack, onPaid }) {
  const [picked, setPicked] = useState([]);
  const [paying, setPaying] = useState(false);
  const rows = partner.earnings;
  const chosen = rows.filter((r) => !r.paid_on && picked.includes(r.order_id));
  const total = chosen.reduce((n, r) => n + r.earned_kobo, 0);
  const owedIds = rows.filter((r) => !r.paid_on).map((r) => r.order_id);
  const all = owedIds.length > 0 && chosen.length === owedIds.length;
  const toggle = (id) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  return (
    <div style={card}>
      <button type="button" style={plain} onClick={onBack}>← All partners</button>
      <div style={{ fontSize: 21, fontWeight: 700, marginTop: 14 }}>{partner.name} · {partner.code}</div>
      <div style={muted}>{[partner.phone, "Every payment their hotels have made in the app"].filter(Boolean).join(" · ")}</div>
      <PartnerStats items={[["Owed now", money(partner.owed_kobo)], ["Paid so far", money(partner.paid_kobo)], ["Earned in total", money(partner.owed_kobo + partner.paid_kobo)]]} />
      {!ready && <div role="alert" style={{ color: "#B42318", fontSize: 13, marginBottom: 10 }}>Payments to partners can’t be recorded yet. Run the PARTNER-SIGNUP-3 database script.</div>}
      {!rows.length ? <div style={muted}>No payments yet. They appear here when one of their hotels pays.</div> : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 640 }}>
            <thead><tr>
              <th scope="col" style={th}><input type="checkbox" aria-label="Pick all owed" checked={all} disabled={!owedIds.length} onChange={() => setPicked(all ? [] : owedIds)} style={{ width: 18, height: 18 }} /></th>
              {["Date", "Hotel", "Hotel paid", "Rate", "Partner earns", "Status"].map((h) => <th key={h} scope="col" style={th}>{h}</th>)}
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.order_id}>
                  <td style={td}>{!r.paid_on && <input type="checkbox" aria-label={`Pick ${r.hotel} ${day(r.date)}`} checked={picked.includes(r.order_id)} onChange={() => toggle(r.order_id)} style={{ width: 18, height: 18 }} />}</td>
                  <td style={td}>{day(r.date)}</td>
                  <td style={td}>{r.hotel}</td>
                  <td style={td}>{money(r.hotel_paid_kobo)}</td>
                  <td style={td}>{r.first ? "First" : "Later"} · {r.rate_pct}%</td>
                  <td style={{ ...td, fontWeight: 700 }}>{money(r.earned_kobo)}</td>
                  <td style={td}><span style={{ borderRadius: 4, padding: "3px 9px", fontWeight: 700, fontSize: 12, whiteSpace: "nowrap", background: r.paid_on ? "#E7F5EC" : "#FFF4DF", color: r.paid_on ? "#136B3A" : "#7A4E00" }}>{r.paid_on ? `Paid ${day(r.paid_on)}` : "Owed"}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 14 }}>
        <span style={muted}>{chosen.length ? `${chosen.length} selected · ${money(total)}` : owedIds.length ? "Tick the payments you have paid." : ""}</span>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button type="button" style={plain} disabled={!rows.length} onClick={() => downloadList(partner)}>Download list</button>
          <button type="button" style={{ ...dark, opacity: chosen.length && ready ? 1 : 0.5 }} disabled={!chosen.length || !ready} onClick={() => setPaying(true)}>{chosen.length ? `Mark ${money(total)} as paid` : "Mark as paid"}</button>
        </div>
      </div>
      {paying && <PayDialog partner={partner} rows={chosen} onClose={() => setPaying(false)} onDone={async (msg) => { setPaying(false); setPicked([]); await onPaid(msg); }} />}
    </div>
  );
}
