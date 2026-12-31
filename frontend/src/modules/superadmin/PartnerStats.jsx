// PARTNER-SIGNUP-3 - the row of figure boxes on the partner screens.
export default function PartnerStats({ items }) {
  return (
    <div style={{ display: "flex", gap: 12, flexWrap: "wrap", margin: "14px 0" }}>
      {items.map(([label, value]) => (
        <div key={label} style={{ flex: "1 1 150px", border: "1px solid #E1E5EC", borderRadius: 8, padding: "14px 16px" }}>
          <div style={{ fontSize: 12, color: "#5B6270", fontWeight: 600 }}>{label}</div>
          <div style={{ fontSize: 26, fontWeight: 700, marginTop: 2 }}>{value}</div>
        </div>
      ))}
    </div>
  );
}
