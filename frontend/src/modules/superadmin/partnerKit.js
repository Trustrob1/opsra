// PARTNER-SIGNUP-3 - shared looks and formatting for the partner screens.
import { ds } from "../../utils/ds";

export const card = { background: "#FFFFFF", border: "1px solid #E1E5EC", borderRadius: 8, padding: "18px 20px", marginBottom: 16, color: "#1B1F28" };
export const field = { display: "block", minHeight: 40, padding: "6px 10px", background: "#FFFFFF", color: "#1B1F28", border: "1px solid #C9CCD3", borderRadius: 6, fontSize: 13, fontFamily: ds.fontDm, boxSizing: "border-box", width: "100%", marginTop: 4 };
export const lab = { display: "block", fontSize: 12, fontWeight: 600, color: "#5B6270" };
export const dark = { background: "#17171A", color: "#FFFFFF", border: "1px solid #17171A", borderRadius: 6, padding: "0 14px", fontSize: 13, fontWeight: 700, cursor: "pointer", minHeight: 40, whiteSpace: "nowrap" };
export const plain = { ...dark, background: "#FFFFFF", color: "#1B1F28", border: "1px solid #C9CCD3" };
export const muted = { color: "#5B6270", fontSize: 13 };
export const th = { textAlign: "left", fontSize: 12, color: "#5B6270", fontWeight: 600, padding: "8px 10px 8px 0", whiteSpace: "nowrap" };
export const td = { borderTop: "1px solid #E1E5EC", fontSize: 13, padding: "10px 10px 10px 0", verticalAlign: "middle" };

export const money = (kobo) => `₦${(Number(kobo || 0) / 100).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
export const day = (iso) => {
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso || "";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
};
export const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
export const errText = (e) => {
  const d = e?.response?.data?.detail;
  if (typeof d === "string") return d;
  if (d?.message) return d.message;
  return "Something went wrong. Please try again.";
};
