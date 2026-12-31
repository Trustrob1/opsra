// PARTNER-SIGNUP-1/3 - partners who hand out the Setup Pack: add them, set the offer, see what is owed,
// open one partner's earnings or their printable Setup Pack.
import { useCallback, useEffect, useState } from "react";
import { getHotelPartners, addHotelPartner, saveHotelPartnerTerms, setHotelPartnerActive } from "../../services/superadmin.service";
import PartnerStats from "./PartnerStats";
import PartnerEarnings from "./PartnerEarnings";
import PartnerSetupPack from "./PartnerSetupPack";
import { card, field, lab, dark, plain, muted, th, td, money, errText } from "./partnerKit";

const TERMS = [["partner_discount_pct", "Hotel discount on first payment, %"], ["partner_first_pct", "Partner share of first payment, %"], ["partner_later_pct", "Partner share of later payments, %"]];
const EMPTY = { name: "", code: "", kind: "", phone: "", email: "" };
const NEW = [["name", "Partner name"], ["code", "Code (3 to 12 letters or numbers)"], ["kind", "What they sell"], ["phone", "Phone"], ["email", "Email"]];

export default function HotelPartnersCard() {
  const [data, setData] = useState(null);
  const [terms, setTerms] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState(null);       // { kind: "earnings" | "pack", id }
  const [open, setOpen] = useState("");         // "add" | "offer" | ""
  const load = useCallback(() => getHotelPartners().then((d) => { setData(d); setTerms(d.terms); }).catch((e) => setMsg(errText(e))), []);
  useEffect(() => { load(); }, [load]);
  const run = async (work, done) => {
    setBusy(true); setMsg("");
    try { await work(); setMsg(done); await load(); } catch (e) { setMsg(errText(e)); } finally { setBusy(false); }
  };
  const copy = async (code) => {
    const link = `${window.location.origin}/go/${code}`;
    try { await navigator.clipboard.writeText(link); setMsg("Link copied."); } catch { setMsg(link); }
  };
  if (!data) return <div style={{ ...card, ...muted }}>{msg || "Loading partners…"}</div>;

  const back = () => { setView(null); setMsg(""); };
  const chosen = view && data.partners.find((p) => p.id === view.id);
  if (chosen && view.kind === "pack") return <PartnerSetupPack partner={chosen} onBack={back} />;
  if (chosen) return <PartnerEarnings partner={chosen} ready={data.payouts_ready} onBack={back} onPaid={async (done) => { setMsg(done); setView(null); await load(); }} />;

  const sum = (key) => data.partners.reduce((n, p) => n + (p[key] || 0), 0);
  const t = data.terms;
  return (
    <div style={card}>
      <div style={{ fontWeight: 700, fontSize: 16 }}>Partners (Setup Pack)</div>
      <p style={{ ...muted, fontSize: 12.5, margin: "4px 0 0" }}>Each partner gets a link and code. A hotel that signs up with it gets the discount on its first payment.</p>
      <PartnerStats items={[["Owed now", money(sum("owed_kobo"))], ["Paid so far", money(sum("paid_kobo"))], ["Paying hotels", sum("paying")]]} />
      <div role="status" style={{ fontSize: 13, minHeight: 18, marginBottom: 6, overflowWrap: "anywhere" }}>{msg}</div>

      {!data.partners.length ? <div style={muted}>No partners yet.</div> : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 700 }}>
            <thead><tr>{["Partner", "Sign-ups", "Paying", "Owed", "Paid", ""].map((h, i) => <th key={i} scope="col" style={th}>{h}</th>)}</tr></thead>
            <tbody>
              {data.partners.map((p) => (
                <tr key={p.id}>
                  <td style={td}><strong>{p.name}</strong><div style={{ color: "#5B6270" }}>{p.code}{p.active ? "" : " · switched off"}</div></td>
                  <td style={td}>{p.signups}</td>
                  <td style={td}>{p.paying}</td>
                  <td style={{ ...td, fontWeight: 700 }}>{money(p.owed_kobo)}</td>
                  <td style={td}>{money(p.paid_kobo)}</td>
                  <td style={{ ...td, paddingRight: 0 }}>
                    <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
                      <button type="button" style={dark} onClick={() => { setMsg(""); setView({ kind: "earnings", id: p.id }); }}>Earnings</button>
                      <button type="button" style={plain} onClick={() => { setMsg(""); setView({ kind: "pack", id: p.id }); }}>Setup Pack</button>
                      <button type="button" style={plain} onClick={() => copy(p.code)}>Copy link</button>
                      <button type="button" disabled={busy} style={plain} onClick={() => run(() => setHotelPartnerActive(p.id, !p.active), p.active ? "Partner switched off." : "Partner switched on.")}>{p.active ? "Switch off" : "Switch on"}</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 14 }}>
        <button type="button" style={plain} aria-expanded={open === "add"} onClick={() => setOpen(open === "add" ? "" : "add")}>+ Add partner</button>
        <button type="button" style={plain} aria-expanded={open === "offer"} onClick={() => setOpen(open === "offer" ? "" : "offer")}>Change offer: {t.partner_discount_pct}% off · {t.partner_first_pct}% first · {t.partner_later_pct}% after</button>
      </div>

      {open === "offer" && (
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "flex-end", marginTop: 14 }}>
          {TERMS.map(([k, text]) => (
            <label key={k} style={lab}>{text}
              <input type="number" min="0" max="50" style={{ ...field, width: 140 }} value={terms[k]} onChange={(e) => setTerms({ ...terms, [k]: e.target.value === "" ? "" : Number(e.target.value) })} /></label>
          ))}
          <button type="button" disabled={busy || TERMS.some(([k]) => terms[k] === "")} style={dark} onClick={() => run(async () => { await saveHotelPartnerTerms(terms); setOpen(""); }, "Offer saved.")}>Save offer</button>
          <div style={{ ...muted, fontSize: 12, flexBasis: "100%" }}>New shares apply to payments not yet marked as paid. A hotel keeps the discount it signed up with.</div>
        </div>
      )}
      {open === "add" && (
        <form onSubmit={(e) => { e.preventDefault(); run(async () => { await addHotelPartner(form); setForm(EMPTY); setOpen(""); }, "Partner added."); }}
          style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end", marginTop: 14 }}>
          {NEW.map(([k, text]) => (
            <label key={k} style={{ ...lab, flex: "1 1 150px" }}>{text}
              <input style={field} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></label>
          ))}
          <button type="submit" disabled={busy} style={dark}>Add partner</button>
        </form>
      )}
    </div>
  );
}
