// PARTNER-SIGNUP-3 - prints one partner's Setup Pack (A6 card, two sides, and the 80 mm slip), and saves the QR.
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** The server's SVG has no viewBox, so it would not resize. Add one and give it the size asked for. */
export function sizedSvg(svg, size) {
  const w = /<svg[^>]*?\swidth="([\d.]+)"/.exec(svg)?.[1];
  const h = /<svg[^>]*?\sheight="([\d.]+)"/.exec(svg)?.[1];
  if (!w || !h) return svg;
  const box = /<svg[^>]*?viewBox=/.test(svg) ? "" : ` viewBox="0 0 ${w} ${h}"`;
  return svg.replace(/(<svg[^>]*?)\swidth="[\d.]+"/, `$1 width="${size}"`).replace(/(<svg[^>]*?)\sheight="[\d.]+"/, `$1 height="${size}"${box}`);
}
export const qrUri = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sizedSvg(svg, 600))}`;

export function downloadQrPng(svg, code) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1200;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, 1200, 1200);
      ctx.drawImage(img, 0, 0, 1200, 1200);
      canvas.toBlob((blob) => {
        if (!blob) return reject(new Error("no image"));
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `setup-pack-qr-${code}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        resolve();
      }, "image/png");
    };
    img.onerror = reject;
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sizedSvg(svg, 1200))}`;
  });
}

const logo = (fill, size) => `<svg width="${size}" height="${size}" viewBox="0 0 34 34" fill="none"><rect x="1" y="1" width="32" height="32" rx="10" fill="${fill}"/><path d="M17 8c5 0 9 3.4 9 7.8 0 4.4-4 7.8-9 7.8-1 0-2-.1-2.9-.4L10 25l1-3.4C9.4 20.2 8 18.1 8 15.8 8 11.4 12 8 17 8z" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/></svg>`;
const icon = (label, d) => `<div style="display:flex;flex-direction:column;align-items:center;gap:5px;width:66px"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#2467E3" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg><span style="font-size:11px;font-weight:600;white-space:nowrap">${label}</span></div>`;
const ICONS = [
  ["Bookings", '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>'],
  ["Rooms", '<path d="M3 18v-8h18v8M3 14h18M7 10V7h4v3"/>'],
  ["Food &amp; drinks", '<path d="M6 3v8M10 3v8M6 7h4M8 11v10M17 3c-2 2-2 6 0 8v10"/>'],
  ["Stock", '<path d="M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8"/>'],
  ["Payments", '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>'],
];
const step = (n, text) => `<div style="display:flex;gap:8px"><b style="color:#2467E3;width:10px;flex:none">${n}</b><span>${text}</span></div>`;

function cardPages(partner, qr, base) {
  const front = `<div class="page" style="background:#17171a;color:#fff">
<div style="position:absolute;left:26px;right:26px;top:20px;display:flex;justify-content:space-between;align-items:center">${logo("#2467E3", 34)}<div style="border:1px solid #b8b8c0;border-radius:4px;padding:5px 10px;font-size:11px;font-weight:700;letter-spacing:2px">SETUP PACK</div></div>
<div style="position:absolute;left:26px;top:68px"><div style="font-size:72px;line-height:.95;font-weight:700;letter-spacing:-3px">Opsra</div><div style="font-size:38px;line-height:1.1;font-weight:500;letter-spacing:-1px">Hospitality</div><div style="margin-top:8px;font-size:14px;color:#b8b8c0">Hotel and shortlet management software</div></div>
<div style="position:absolute;left:0;top:212px;width:397px;height:232px;background:#2467E3"></div>
<div style="position:absolute;left:22px;top:240px;width:312px"><div style="background:#0b0b0d;border-radius:9px 9px 0 0;padding:7px 7px 9px"><img src="${base}/images/hospitality-hero-desktop.jpg" style="display:block;width:298px;height:150px;object-fit:cover;object-position:left top"></div><div style="margin:0 -12px;height:10px;background:#c9ccd3;border-radius:0 0 10px 10px"></div></div>
<div style="position:absolute;right:18px;top:258px;width:92px;background:#0b0b0d;border-radius:14px;padding:4px"><img src="${base}/images/hospitality-hero-phone.jpg" style="display:block;width:84px;height:164px;object-fit:cover;object-position:top;border-radius:10px"></div>
<div style="position:absolute;left:0;top:444px;width:397px;height:77px;background:#fff;color:#1b1f28;display:flex;align-items:center;justify-content:center;gap:7px">${ICONS.map(([l, d]) => icon(l, d)).join("")}</div>
<div style="position:absolute;left:26px;right:26px;top:521px;height:38px;display:flex;justify-content:space-between;align-items:center;font-size:12px"><span style="font-weight:700;letter-spacing:1.5px">FREE TRIAL INCLUDED</span><span style="color:#b8b8c0">Laptop, tablet and phone</span></div>
</div>`;
  const back = `<div class="page" style="background:#f3f3f1;color:#1b1f28">
<div style="position:absolute;left:26px;right:26px;top:22px;font-size:26px;line-height:1.12;letter-spacing:-.7px;font-weight:700">Run your hotel or shortlet from booking to checkout.</div>
<div style="position:absolute;left:104px;top:100px;width:190px;height:190px;border-radius:50%;background:#dbe6fb"></div>
<div style="position:absolute;left:60px;right:60px;top:309px;height:1px;background:#c9ccd3"></div>
<img src="${base}/images/hospitality-guest-ade.webp" style="position:absolute;left:67px;top:88px;width:264px;height:221px;object-fit:contain">
<div style="position:absolute;left:26px;top:322px;width:195px"><div style="font-size:11px;font-weight:700;letter-spacing:1.5px;color:#5b6270">WHAT YOU NEED</div><div style="margin-top:5px;font-size:12px;line-height:1.5">Laptop, tablet or phone with a web browser<br>Internet connection<br>Your rooms, prices and staff names</div><div style="margin-top:10px;font-size:12px;line-height:1.6;font-weight:600">${step(1, "Scan the code and sign up.")}${step(2, "We check and approve.")}${step(3, "Your free trial starts.")}</div></div>
<div style="position:absolute;right:26px;top:322px;width:126px;text-align:center"><div style="background:#fff;border:1px solid #e1e5ec;border-radius:4px;padding:7px"><img src="${qr}" style="display:block;width:110px;height:110px"></div><div style="margin-top:6px;background:#2467E3;color:#fff;border-radius:4px;padding:6px 0;font-size:13px;font-weight:700">Scan to start</div></div>
<div style="position:absolute;left:0;right:0;bottom:0;height:74px;background:#17171a;color:#fff;display:flex;justify-content:space-between;align-items:center;padding:0 26px"><div style="max-width:200px"><div style="font-size:10px;font-weight:700;letter-spacing:1.5px;color:#b8b8c0">SUPPLIED BY</div><div style="font-size:17px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(partner.name)}</div><div style="font-size:12px;color:#b8b8c0">Partner code: ${esc(partner.code)}</div></div><div style="font-size:12px;color:#b8b8c0">opsra.com.ng/hospitality</div></div>
</div>`;
  return front + back;
}

function slipPage(partner, qr) {
  return `<div class="slip">
<div style="display:flex;align-items:center;gap:8px;font-size:20px;font-weight:700;letter-spacing:-.5px">${logo("#000", 28)}<span>Opsra Hospitality</span></div>
<div style="width:100%;border-top:2px solid #000"></div>
<div style="font-weight:600">Your printer works.</div>
<div style="font-size:28px;font-weight:700;line-height:1.1;letter-spacing:-.8px">Now set up what you sell.</div>
<img src="${qr}" style="width:184px;height:184px;display:block">
<div style="background:#000;color:#fff;border-radius:4px;padding:10px 18px;font-weight:700">Scan to get started</div>
<div style="font-size:13px">opsra.com.ng/hospitality</div>
<div>Hotels and shortlets, from<br>booking to checkout.<br><b>Free to set up. Free trial.</b></div>
<div style="width:100%;border-top:2px dashed #000"></div>
<div style="font-size:14px">Have ready: room prices,<br>staff names and items you sell.</div>
<div style="width:100%;border-top:2px dashed #000"></div>
<div style="font-size:14px">From: ${esc(partner.name)}<br>Code: ${esc(partner.code)}</div>
</div>`;
}

const SHEET = {
  card: "@page{size:105mm 148mm;margin:0}.page{position:relative;width:397px;height:559px;overflow:hidden;break-after:page}.page:last-child{break-after:auto}",
  slip: "@page{size:80mm 210mm;margin:0}.slip{width:302px;box-sizing:border-box;padding:24px 20px;font-size:15px;line-height:1.45;display:flex;flex-direction:column;align-items:center;text-align:center;gap:14px;color:#000}",
};

/** The full page for one of the two pieces - used to print it and to preview it on screen. */
export function packHtml(kind, partner, svg) {
  const qr = qrUri(svg);
  const body = kind === "card" ? cardPages(partner, qr, window.location.origin) : slipPage(partner, qr);
  return `<!doctype html><html><head><meta charset="utf-8"><title>Setup Pack ${kind} - ${esc(partner.code)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@400;500;600;700&display=swap">
<style>*{-webkit-print-color-adjust:exact;print-color-adjust:exact}body{margin:0;background:#fff;font-family:'Hanken Grotesk',Arial,sans-serif}${SHEET[kind]}</style></head><body>${body}</body></html>`;
}

/** Opens the print window. Call straight from a click, so the browser allows it. Returns false if it was blocked. */
export function printPack(kind, partner, svg) {
  const win = window.open("", "_blank", "width=520,height=720");
  if (!win) return false;
  win.document.write(packHtml(kind, partner, svg));
  win.document.close();
  const images = [...win.document.images].map((i) => (i.complete ? null : new Promise((done) => { i.onload = i.onerror = done; })));
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  Promise.race([Promise.all(images).then(() => win.document.fonts?.ready), wait(5000)])
    .then(() => wait(300))
    .then(() => { win.focus(); win.print(); });
  return true;
}
