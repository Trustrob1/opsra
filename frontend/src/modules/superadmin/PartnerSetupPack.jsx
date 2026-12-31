// PARTNER-SIGNUP-3 - one partner's Setup Pack: their QR code, and the card and slip ready to print.
import { useEffect, useState } from "react";
import { getHotelPartnerQr } from "../../services/superadmin.service";
import { printPack, packHtml, qrUri, downloadQrPng } from "./printSetupPack";
import { card, dark, plain, muted, errText } from "./partnerKit";

// A shrunk, look-only copy of a printed piece.
function Preview({ label, html, width, height, offset = 0 }) {
  const scale = 190 / width;
  return (
    <figure style={{ margin: 0 }}>
      <div style={{ width: width * scale, height: height * scale, overflow: "hidden", border: "1px solid #E1E5EC", borderRadius: 6 }}>
        <iframe title={label} srcDoc={html} tabIndex={-1} scrolling="no" style={{ width, height: height + offset, border: 0, pointerEvents: "none", transformOrigin: "0 0", transform: `scale(${scale}) translateY(${-offset}px)`, display: "block" }} />
      </div>
      <figcaption style={{ ...muted, fontSize: 12, marginTop: 6, textAlign: "center" }}>{label}</figcaption>
    </figure>
  );
}

export default function PartnerSetupPack({ partner, onBack }) {
  const [qr, setQr] = useState(null);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    let alive = true;
    getHotelPartnerQr(partner.id).then((d) => { if (alive) setQr(d); }).catch((e) => { if (alive) setMsg(errText(e)); });
    return () => { alive = false; };
  }, [partner.id]);
  const print = (kind) => { if (!printPack(kind, partner, qr.svg)) setMsg("Your browser blocked the print window. Allow pop-ups for this site and try again."); };
  const copy = async () => { try { await navigator.clipboard.writeText(qr.link); setMsg("Link copied."); } catch { setMsg(qr.link); } };
  return (
    <div style={card}>
      <button type="button" style={plain} onClick={onBack}>← All partners</button>
      <div style={{ fontSize: 21, fontWeight: 700, marginTop: 14 }}>Setup Pack · {partner.name}</div>
      <div style={muted}>Name, code and QR are filled in for this partner.</div>
      <div role="status" style={{ fontSize: 13, minHeight: 18, margin: "8px 0", overflowWrap: "anywhere" }}>{msg || (qr ? "" : "Making the QR code…")}</div>
      {qr && (
        <div style={{ display: "flex", gap: 20, flexWrap: "wrap", alignItems: "flex-start" }}>
          <div style={{ border: "1px solid #E1E5EC", borderRadius: 8, padding: 16, width: 250, maxWidth: "100%", boxSizing: "border-box", textAlign: "center" }}>
            <img src={qrUri(qr.svg)} alt={`QR code for ${qr.link}`} style={{ width: 180, height: 180 }} />
            <div style={{ ...muted, fontSize: 12, margin: "8px 0 12px", overflowWrap: "anywhere" }}>Opens {qr.link}</div>
            <button type="button" style={{ ...plain, width: "100%", marginBottom: 8 }} onClick={() => downloadQrPng(qr.svg, partner.code).catch(() => setMsg("Could not make the picture. Try again."))}>Download QR (PNG)</button>
            <button type="button" style={{ ...plain, width: "100%" }} onClick={copy}>Copy link</button>
          </div>
          <div style={{ flex: "1 1 260px" }}>
            <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "flex-start", marginBottom: 14 }}>
              <Preview label="Card front" html={packHtml("card", partner, qr.svg)} width={397} height={559} />
              <Preview label="Card back" html={packHtml("card", partner, qr.svg)} width={397} height={559} offset={559} />
              <Preview label="Printer slip" html={packHtml("slip", partner, qr.svg)} width={302} height={780} />
            </div>
            <p style={{ ...muted, marginTop: 0 }}>Before printing many, print one and scan it with your phone. It should open the address shown under the QR code.</p>
            <p style={muted}>Card: A6, two pages (front and back). In the print box, turn on “Background graphics” and set margins to none.</p>
            <p style={muted}>Slip: for the 80 mm receipt printer.</p>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <button type="button" style={dark} onClick={() => print("card")}>Print card (A6, both sides)</button>
              <button type="button" style={plain} onClick={() => print("slip")}>Print slip (80 mm)</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
