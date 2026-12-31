/**
 * frontend/src/pages/HospitalityLandingPage.jsx
 * HOSP-LANDING-1 — public landing page for Opsra's hospitality product (hotels, restaurants, bars, shortlets).
 * Registered in App.jsx at `/hospitality`. Standalone page (no AppShell, no staff auth).
 * Styles: HospitalityLandingPage.css, scoped under `.hl`, every class prefixed `hl-`.
 * Look (HOSP-LANDING-2): charcoal hero with the product on a monitor and an iPhone (drawn in CSS), Hanken Grotesk, neutral cards, squared buttons.
 * Design source: the Claude Design canvas "Opsra Hospitality: Landing page design" (desktop + two mobile boards).
 *
 * THINGS TRUST EDITS (all at the top of this file):
 *   SALES_WA   international format, digits only. The demo form and every "Book a demo" button open WhatsApp to this number.
 *
 * IMAGES (frontend/public/images). A photo slot is hidden until its file exists, then shows the photo.
 *   Drop a file with the exact name in frontend/public/images and it appears. Suggested ratios in brackets (the CSS crops with object-fit).
 *   hospitality-hero-desktop.jpg      Opsra screenshot shown on the hero monitor (about 2:1, cropped from the left top)
 *   hospitality-checkout.jpg [16:9]   guest paying at the front desk (section "Know where every naira goes"; people left, clear space right)
 *   hospitality-hero-phone.jpg        Opsra screenshot shown on the hero iPhone (about 1:1.92)
 *   hospitality-rooms.jpg [3:2]       hotel room, made up
 *   hospitality-kitchen.jpg [3:2]     chef plating food
 *   hospitality-bar.jpg [3:2]         bar shelves or stockroom
 *   hospitality-billing.jpg [3:2]     reception, guest paying
 *   hospitality-stockroom.jpg [3:2]   storekeeper counting stock (dark section)
 *   hospitality-guest-ade.webp        seated guest, transparent (how it connects)
 *   hospitality-owner-phone.webp      owner with phone, transparent (what it saves you)
 *   hospitality-manager-busy.webp     manager with notebook, transparent (five places)
 *   hospitality-arrival.jpg [4:5]     guest arriving at the lobby (journey)
 *   hospitality-owner.jpg [4:5]       owner reviewing on a phone
 *   hospitality-who-hotel.jpg, -restaurant.jpg, -bar.jpg, -apartment.jpg [4:3]
 *   hospitality-shot-reservations.jpg, -housekeeping.jpg, -restaurant.jpg, -inventory.jpg, -billing.jpg, -reports.jpg [16:10]
 *     real Opsra screenshots for the department explorer. Use screenshots with no real guest names or amounts unless you have permission.
 *
 * The bottle example is labelled as an illustration. No testimonials or numbers about customers are claimed; plan prices are in PLANS and PRICE_SECTIONS.
 */
import { useEffect, useState, useRef } from "react";
import "./HospitalityLandingPage.css";
import { getHotelSignupInfo } from "../services/hotelSignup.service";   // HOTEL-SIGNUP-1
import { salesWaLink, recallPartnerDetails, SALES_WA as SALES_WA_NUMBER } from '../utils/salesContact';

const SALES_WA = SALES_WA_NUMBER;
const waHref = (_num, text) => salesWaLink(text);   // adds the visitor's partner code, if any
const DEMO_MSG = "Hi, I'd like a demo of Opsra for my hotel or shortlet.";

const TITLE = "Opsra | Hotel and shortlet management, from booking to checkout";
const DESC =
  "Run your hotel or shortlet on one platform: reservations, rooms, housekeeping, food and drinks, stock and payments.";

const IMG = (name) => `/images/hospitality-${name}.jpg`;

const ICONS = {
  booking: <><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
  room: <path d="M3 18v-8h18v8M3 14h18M7 10V7h4v3" />,
  order: <path d="M6 3v8M10 3v8M6 7h4M8 11v10M17 3c-2 2-2 6 0 8v10" />,
  stock: <path d="M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8" />,
  bill: <path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6" />,
};

// A photo slot: shows the photo when the file exists, otherwise nothing (the CSS closes the gap).
function Photo({ slot, alt, className = "" }) {
  const [bad, setBad] = useState(false);
  if (bad) return null;
  return <img className={`hl-img ${className}`} src={IMG(slot)} alt={alt} onError={() => setBad(true)} />;
}

// The hero animation: a guest orders on the phone and these three updates follow.

const STRIP_ICONS = [
  "M3 19V6M3 15h18v4M21 15v-3a3 3 0 0 0-3-3h-7v6M5.4 11a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0",
  "M6 3v6a2 2 0 0 0 4 0V3M8 11v10M18 21V3c-2.5 1.5-4 4.5-4 9h4",
  "M4 4h16l-8 9zM12 13v7M8 20h8",
  "M3.5 15a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0-9 0M11.2 11.8L20 3M16 7l3 3",
];
const STRIP = ["Hotels", "Restaurants", "Bars and lounges", "Shortlets"];

const GATHER = [
  ["Bookings", "in a notebook", "New booking", "Room 204, 3 nights"],
  ["Room status", "in someone's head", "Room is ready", "Cleaned and inspected"],
  ["Orders", "on paper", "Dinner ordered", "Sent to the kitchen"],
  ["Stock", "in the store book", "Stock updated", "2 drinks deducted"],
  ["Bills", "in the till", "Bill settled", "₦258,500 paid"],
];

const SLIPS = [
  { c: "#B23650", bg: "#FBE4E8", t: "No guest leaves without paying", x: "The front desk sees what is still owed before check-out.",
    from: "Front desk", a: "Room 112 is checking out", d: "\u20a645,000 hasn't been paid",
    icon: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18M7 15h4" /></> },
  { c: "#A85F08", bg: "#FCEBD8", t: "No drink leaves without a sale", x: "You see it when the bottles left don't match what was sold.",
    from: "Stock count", a: "Bar stock doesn't match", d: "7 bottles can't be explained",
    icon: <path d="M10 2h4v5l2 3v11a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10l2-3zM8 14h8" /> },
  { c: "#1C7A4B", bg: "#E2F3EA", t: "No clean room sits empty", x: "The moment housekeeping finishes, the front desk can sell it.",
    from: "Housekeeping", a: "Room 207 is ready", d: "You can sell it tonight",
    icon: <><path d="M3 19V6M3 15h18v4M21 15v-3a3 3 0 0 0-3-3h-7v6" /><circle cx="7" cy="11" r="1.6" /></> },
];

function SlipsSection() {
  const svg = (icon) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">{icon}</svg>
  );
  return (
    <section className="hl-wrap hl-sec hl-slip" id="saves">
      <div className="hl-slip-head">
        <h2 className="hl-h2">When everything is in one place, nothing slips.</h2>
        <p className="hl-slip-sub">Opsra notices the small things that cost a hotel money every week.</p>
      </div>
      <div className="hl-slip-vis">
        <span className="hl-splash hl-splash-owner" aria-hidden="true" />
        <span className="hl-slip-floor" aria-hidden="true" />
        <img src="/images/hospitality-owner-phone.webp" alt="A hotel owner checking his phone" width="475" height="1300" loading="lazy" />
        {SLIPS.map((s, i) => (
          <div key={s.from} className={`hl-slip-card hl-slip-c${i}`}>
            <i style={{ background: s.bg, color: s.c }} aria-hidden="true">{svg(s.icon)}</i>
            <div><small>{s.from}</small><b>{s.a}</b><span style={{ color: s.c }}>{s.d}</span></div>
          </div>
        ))}
      </div>
      <div className="hl-slip-list">
        {SLIPS.map((s) => (
          <div key={s.t} className="hl-slip-row">
            <i style={{ background: s.c }} aria-hidden="true">{svg(s.icon)}</i>
            <div><h3>{s.t}</h3><p>{s.x}</p></div>
          </div>
        ))}
      </div>
    </section>
  );
}

const STAY_ICONS = [
  <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
  <><path d="M3 19V6M3 15h18v4M21 15v-3a3 3 0 0 0-3-3h-7v6" /><circle cx="7" cy="11" r="1.6" /></>,
  <><circle cx="8" cy="15" r="4" /><path d="M11 12l9-9M16 7l3 3" /></>,
  <path d="M6 3v7a2 2 0 0 0 4 0V3M8 3v18M18 21V3c-2.5 1.5-3.5 4-3.5 9H18" />,
  <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18M7 15h4" /></>,
  <><rect x="6" y="2" width="12" height="20" rx="2.5" /><path d="M11 18h2" /></>,
];
const STAY = [
  ["2:14pm", "Ms Ade books a room", "It shows on your calendar", "3 nights", "#2467E3", "#E3ECFD"],
  ["3:30pm", "Housekeeping cleans 204", "Front desk sees that it is ready", "Room ready", "#1C7A4B", "#E2F3EA"],
  ["4:05pm", "She checks in", "Her bill opens automatically", "Bill opened", "#A85F08", "#FCEBD8"],
  ["8:20pm", "She orders dinner", "Kitchen gets the order, stock goes down", "+ \u20a618,500", "#6B4FD0", "#ECE7FA"],
  ["Next morning", "She checks out and pays", "Room, food and drinks on one bill", "\u20a6258,500 paid", "#B23650", "#FBE4E8"],
  ["Same day", "You check your phone", "You see what she paid and what is owed", "Nothing owed", "#17171A", "#FFDF7E"],
];

function StaySection() {
  return (
    <section className="hl-wrap hl-sec hl-stay" id="journey">
      <div className="hl-stay-l">
        <h2 className="hl-h2">One guest, from booking to check-out.</h2>
        <p className="hl-stay-sub">Follow Ms Ade's stay. Nobody has to call anybody.</p>
        <div className="hl-stay-guest">
          <span className="hl-splash hl-splash-guest" aria-hidden="true" />
          <img src="/images/hospitality-guest-ade.webp" alt="A hotel guest seated with her tablet and suitcase" width="720" height="601" loading="lazy" />
        </div>
      </div>
      <ol className="hl-stay-tl">
        {STAY.map(([time, t, x, chip, c, bg], i) => (
          <li key={t}>
            <i style={{ background: c }} aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">{STAY_ICONS[i]}</svg>
            </i>
            <div className="hl-stay-card" style={{ background: bg, "--sc": c }}>
              <div>
                <small>{time}</small>
                <b>{t}</b>
                <span>{x}</span>
              </div>
              <em>{chip}</em>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

const OWNER_ROWS = ["Sales for the day", "Which rooms are ready", "What's running low in stock"];

const WHO = [
  ["hotel", "Boutique hotel", "HOTELS", "Run the front desk and every floor from one screen.", ["Reservations and check-in", "Housekeeping", "One bill per stay"]],
  ["restaurant", "Hotel restaurant", "HOTEL RESTAURANTS", "Take orders and know what each plate costs you.", ["Table and room service orders", "Recipe costing", "Charge to the room"]],
  ["bar", "Lounge bar", "BARS AND LOUNGES", "Sell drinks and keep count of every bottle.", ["Bar orders", "Stock counts", "Daily close"]],
  ["apartment", "Shortlet", "SHORTLETS", "Fill your units and look after guests from your phone.", ["Online booking", "Guest requests", "Cleaning jobs"]],
];

// Each step carries three example rows; `done` rows show a green "Added" tag.
const STEPS = [
  ["1", "We learn your business", "How you run things today.", [["How do guests book?", "WhatsApp"], ["Who takes payment?", "Front desk"], ["How do you count stock?", "A notebook"]]],
  ["2", "We set it up", "Rooms, menus, stock.", [["24 rooms", "Added"], ["86 menu items", "Added"], ["Bar and kitchen stock", "Added"]], true],
  ["3", "We train your team", "Each person, their own workflow.", [["Front desk", "Bookings"], ["Kitchen", "Orders"], ["Housekeeping", "Room list"]]],
];

const FAQ = [
  ["What is Opsra Hospitality?", "One platform to run a hotel or shortlet end to end: reservations, rooms, housekeeping, food and drinks, stock and payments. You use the parts you need."],
  ["Does it cover my restaurant and bar?", "Yes. Menus, orders, recipe costing, stock and billing are built in."],
  ["Will my staff need training?", "We train each team on the workflows they use."],
  ["How much does it cost?", "Plans start at ₦40,000 a month for up to 15 rooms. Setup and training are agreed with you separately."],
  ["How do we start?", "Book a 15-minute walkthrough. We'll show you the platform on your own workflows."],
];

// Product screen cards for "For your guests" and "Everything your team needs".
// Each card's artwork is drawn at a fixed size and scaled to the card's width.
function useNarrow() {
  const q = "(max-width: 820px)";
  const [narrow, setNarrow] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setNarrow(m.matches);
    on();
    m.addEventListener?.("change", on);
    return () => m.removeEventListener?.("change", on);
  }, []);
  return narrow;
}

function Stage({ w, h, children }) {
  const ref = useRef(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const fit = () => setScale(el.clientWidth / w);
    fit();
    if (!("ResizeObserver" in window)) return undefined;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [w]);
  return (
    <div ref={ref} className="hl-bn-stage" style={{ aspectRatio: `${w} / ${h}` }} aria-hidden="true">
      <div className="hl-bn-art" style={{ width: w, height: h, transform: `scale(${scale})` }}>{children}</div>
    </div>
  );
}

const Shot = ({ name, ...style }) => (
  <img className="hl-bn-ui" src={IMG(name)} alt="" loading="lazy" style={style} />
);
const Device = ({ name, ...style }) => (
  <div className="hl-bn-ph" style={style}><img src={IMG(name)} alt="" loading="lazy" /></div>
);
const Tag = ({ k, children }) => <span className={`hl-bn-tag hl-bn-${k}`}>{children}</span>;

const QR = (() => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: 441 }, (_, i) => {
    const r = Math.floor(i / 21), c = i % 21;
    for (const [fr, fc] of [[0, 0], [0, 14], [14, 0]]) {
      if (r >= fr - 1 && r <= fr + 7 && c >= fc - 1 && c <= fc + 7) {
        const y = r - fr, x = c - fc;
        if (y < 0 || y > 6 || x < 0 || x > 6) return false;
        return y === 0 || y === 6 || x === 0 || x === 6 || (y >= 2 && y <= 4 && x >= 2 && x <= 4);
      }
    }
    return rnd() < 0.48;
  });
})();
const QrCard = ({ pad, ...style }) => (
  <div className="hl-bn-ui hl-bn-qr" style={{ padding: pad, ...style }}>
    <div>{QR.map((on, i) => <i key={i} className={on ? "hl-bn-on" : ""} />)}</div>
    <b>Room 204</b><small>Scan to order</small>
  </div>
);

const TICKETS = [
  ["Room 204", "8 min", ["1 Grilled fish", "2 Chapman"], "in", "Preparing"],
  ["Table 6", "14 min", ["2 Jollof rice", "1 Fruit platter"], "ok", "Ready"],
  ["Bar 2", "31 min", ["1 Club sandwich", "3 Fresh juice"], "bad", "Running late"],
];
const Tickets = ({ at }) => TICKETS.map(([room, time, items, k, t], i) => (
  <div key={room} className="hl-bn-ui hl-bn-ticket" style={{ left: at[i][0], top: at[i][1] }}>
    <div className="hl-bn-th"><b>{room}</b><small>{time}</small></div>
    <div className="hl-bn-ti">{items.map((x) => <span key={x}>{x}</span>)}</div>
    <Tag k={k}>{t}</Tag>
  </div>
));

function GuestSection() {
  const m = useNarrow();
  const cards = [
    [7, "#EFEAFB", "Online booking", "Guests pick their dates and book from your own booking page, your website or a link on Instagram.",
      m ? <Stage w={350} h={460}>
        <Shot name="book-standard" left={20} top={24} width={310} />
        <Shot name="book-deluxe" left={20} top={102} width={310} />
        <Shot name="book-pay" right={20} top={166} width={250} zIndex={3} />
      </Stage> : <Stage w={664} h={310}>
        <Shot name="book-standard" left={30} top={56} width={390} zIndex={2} />
        <Shot name="book-deluxe" left={30} top={152} width={360} opacity={0.95} />
        <Shot name="book-exec" left={30} top={226} width={360} opacity={0.95} />
        <Shot name="book-pay" right={28} top={10} width={262} zIndex={3} />
      </Stage>],
    [5, "#EAF1FD", "Room QR ordering", "A code in each room opens your menu. The order goes to the kitchen and onto the guest's bill.",
      m ? <Stage w={350} h={320}>
        <Device name="shot-restaurant" right={14} top={48} width={190} />
        <QrCard pad={12} left={16} top={118} width={140} />
      </Stage> : <Stage w={468} h={310}>
        <Device name="shot-restaurant" right={34} top={44} width={218} />
        <QrCard pad={16} left={30} top={72} width={170} />
      </Stage>],
    [5, "#E7F3EC", "Guest services", "Laundry, car wash, airport pickup, housekeeping or a broken AC, requested from the guest's phone.",
      m ? <Stage w={350} h={320}><Device name="hero-phone" left={57} top={46} width={236} /></Stage>
        : <Stage w={468} h={310}><Device name="hero-phone" left={116} top={32} width={236} /></Stage>],
    [7, "#FBECE0", "Live kitchen orders", "See what's being prepared, what's ready and what's running late, in the kitchen and at the bar.",
      m ? <Stage w={350} h={446}><Tickets at={[[20, 22], [125, 150], [20, 278]]} /></Stage>
        : <Stage w={664} h={310}><Tickets at={[[30, 50], [251, 84], [472, 118]]} /></Stage>],
  ];
  return (
    <section className="hl-wrap hl-sec">
      <h2 className="hl-h2 hl-wide">Fewer calls to reception. More orders.</h2>
      <div className="hl-bn-grid">
        {cards.map(([span, bg, t, p, art]) => (
          <div key={t} className={`hl-bn-card hl-bn-c${span}`} style={{ background: bg }}>
            <h3>{t}</h3><p>{p}</p>{art}
          </div>
        ))}
      </div>
    </section>
  );
}

const Panel = ({ m, pad, children }) => (
  <div className="hl-bn-ui" style={{ left: m ? 16 : 30, right: m ? 16 : 30, top: m ? 22 : 32, padding: pad }}>{children}</div>
);
const Line = ({ a, b, className = "" }) => (
  <div className={`hl-bn-row ${className}`}><span>{a}</span>{b}</div>
);
const CAL = [["204", "Ms Ade", 1, 3, "#2467E3"], ["205", "Mrs Bello", 3, 3, "#1C9A5E"], ["301", "Chidi O.", 0, 2, "#E08A2E"], ["302", "Ngozi E.", 2, 4, "#7C5CE0"]];
const STOCK = [["Bottled water", "Main store · 240", "ok", "In stock"], ["Chapman", "Bar · 12", "wa", "Running low"], ["Tilapia", "Kitchen · 0", "bad", "Out of stock"], ["Rice", "Kitchen · 85kg", "ok", "In stock"], ["Orange juice", "Bar · 9", "wa", "Running low"]];
const WEEK = [["Mon", 44], ["Tue", 58], ["Wed", 50], ["Thu", 72], ["Fri", 64], ["Sat", 96], ["Sun", 84]];

function TeamSection() {
  const m = useNarrow();
  const [at, setAt] = useState(0);
  const onScroll = (e) => {
    const el = e.currentTarget;
    const max = el.scrollWidth - el.clientWidth;
    setAt(max > 0 ? Math.round((el.scrollLeft / max) * 5) : 0);
  };
  const off = m ? 34 : 52;
  const days = m ? ["18", "19", "20", "21", "22", "23"] : ["Fri 18", "Sat 19", "Sun 20", "Mon 21", "Tue 22", "Wed 23"];
  const S = (w, children) => <Stage w={m ? 312 : w} h={m ? 290 : 280}>{children}</Stage>;
  const cards = [
    [7, "#EAF1FD", "Reservations", "Every booking and guest in one calendar.",
      S(664, <Panel m={m} pad={m ? "12px 8px" : "14px 18px"}>
        <div className="hl-bn-days" style={{ gridTemplateColumns: `${off}px repeat(6,1fr)` }}>
          <span />{days.map((d) => <span key={d}>{d}</span>)}
        </div>
        {CAL.map(([room, who, s, l, c]) => (
          <div key={room} className="hl-bn-cal">
            <b>{room}</b>
            <span style={{ background: c, left: `calc(${off}px + (100% - ${off}px) * ${s} / 6)`, width: `calc((100% - ${off}px) * ${l} / 6 - 6px)`, fontSize: m ? 11 : 13, padding: m ? "7px 6px" : "7px 10px" }}>{who}</span>
          </div>
        ))}
      </Panel>)],
    [5, "#E7F3EC", "Housekeeping", "Know which rooms are ready, right now.",
      S(468, <div className="hl-bn-ui hl-bn-hk" style={m ? { left: 16, top: 22, width: 420, height: 300 } : { left: 30, top: 32, width: 640, height: 300 }}>
        <img src={IMG("shot-housekeeping")} alt="" loading="lazy" style={m ? { width: 560, margin: "-35px 0 0 -77px" } : { width: 840, margin: "-52px 0 0 -116px" }} />
      </div>)],
    [5, "#FBECE0", "Restaurant and bar", "Orders from table to kitchen to bill.",
      S(468, <Panel m={m} pad={18}>
        <b style={{ fontSize: 16 }}>Table 6</b>
        <Line a="2 Jollof rice" b={<b>₦14,000</b>} />
        <Line a="1 Fruit platter" b={<b>₦3,000</b>} />
        <Line a="2 Chapman" b={<b>₦3,000</b>} />
        <div className="hl-bn-btn">Charge to Room 204</div>
      </Panel>)],
    [7, "#F5EFE4", "Inventory", "Stock by location, down to the ingredient.",
      S(664, <Panel m={m} pad="8px 20px">
        {STOCK.map(([a, b, k, t]) => (
          <Line key={a} a={<><b>{a}</b> <small>&nbsp;{b}</small></>} b={<Tag k={k}>{t}</Tag>} />
        ))}
      </Panel>)],
    [7, "#EFEAFB", "Billing", "Bills, payments and receipts that match.",
      S(664, <Panel m={m} pad="18px 20px">
        <div className="hl-bn-th"><b style={{ fontSize: 16 }}>Receipt 0001042</b><Tag k="ok">Paid</Tag></div>
        <div style={{ marginTop: 10 }}>
          <Line a="Card" b={<b>₦180,000</b>} />
          <Line a="Transfer" b={<b>₦74,000</b>} />
          <Line a="Cash" b={<b>₦20,000</b>} />
        </div>
        <Line className="hl-bn-total" a={<b>Total</b>} b={<b style={{ fontSize: 26 }}>₦274,000</b>} />
      </Panel>)],
    [5, "#FFFFFF", "Reports", "A clear picture without chasing staff.",
      S(468, <Panel m={m} pad="18px 22px">
        <div className="hl-bn-th" style={{ alignItems: "baseline" }}>
          <div><small>Sales this week</small><b style={{ display: "block", fontSize: m ? 22 : 28 }}>₦4,862,500</b></div>
          <Tag k="in">Last 7 days</Tag>
        </div>
        <div className="hl-bn-bars" style={{ gap: m ? 9 : 14 }}>
          {WEEK.map(([d, h]) => <i key={d} style={{ height: `${h}%`, background: h === 96 ? "#2467E3" : "#C9DAF7" }} />)}
        </div>
        <div className="hl-bn-wd" style={{ gap: m ? 9 : 14 }}>{WEEK.map(([d]) => <span key={d}>{d}</span>)}</div>
      </Panel>)],
  ];
  return (
    <section className="hl-bn-team">
      <div className="hl-wrap">
        <h2 className="hl-h2 hl-wide">Everything your team needs.</h2>
        <div className="hl-bn-grid hl-bn-swipe" onScroll={m ? onScroll : undefined}>
          {cards.map(([span, bg, t, p, art]) => (
            <div key={t} className={`hl-bn-card hl-bn-c${span}`} style={{ background: bg }}>
              <h3>{t}</h3><p>{p}</p>{art}
            </div>
          ))}
        </div>
        <div className="hl-bn-dots" aria-hidden="true">
          {cards.map((c, i) => <i key={c[2]} className={i === at ? "hl-on" : ""} />)}
        </div>
      </div>
    </section>
  );
}

// Owner section: a phone that slides up once, counts the day's sales and fills the rooms bar.
const OWNER_SALES = 1284500;
const OWNER_LOW = [["Chapman", "12 left"], ["Tilapia", "3 left"], ["Bath towels", "9 left"]];
const OWNER_BARS = [40, 55, 48, 70, 62, 100, 84];

function OwnerSection() {
  const ref = useRef(null);
  const [on, setOn] = useState(false);
  const [sales, setSales] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    if (!("IntersectionObserver" in window)) { setOn(true); return undefined; }
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { setOn(true); io.disconnect(); }
    }, { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!on) return undefined;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setSales(OWNER_SALES); return undefined; }
    let raf = 0, t0 = 0;
    const tick = (t) => {
      if (!t0) t0 = t;
      const k = Math.min(1, Math.max(0, (t - t0 - 500) / 1400));
      setSales(Math.round(OWNER_SALES * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [on]);
  return (
    <section className="hl-wrap hl-sec">
      <div ref={ref} className={`hl-own${on ? " hl-own-in" : ""}`}>
        <div className="hl-own-copy">
          <h2>Can't be everywhere? You'll still know.</h2>
          <p className="hl-own-lead">Check your hotel from your phone, the way you check your bank app.</p>
          <ul className="hl-own-rows">
            {OWNER_ROWS.map((r) => <li key={r}>{r}</li>)}
          </ul>
        </div>
        <div className="hl-own-stage" aria-hidden="true">
          <div className="hl-own-phone">
            <small>Thursday, 9:42 pm</small>
            <b className="hl-own-title">Today at your hotel</b>
            <div className="hl-own-card">
              <small>Sales today</small>
              <b className="hl-own-big">₦{sales.toLocaleString("en-NG")}</b>
              <div className="hl-own-bars">
                {OWNER_BARS.map((h, i) => <i key={i} className={h === 100 ? "hl-own-peak" : ""} style={{ height: `${h}%` }} />)}
              </div>
            </div>
            <div className="hl-own-card">
              <small>Rooms ready</small>
              <b className="hl-own-big">18 of 24</b>
              <div className="hl-own-track"><i /></div>
            </div>
            <div className="hl-own-card">
              <small>Running low</small>
              {OWNER_LOW.map(([a, b]) => <div key={a} className="hl-own-line"><span>{a}</span><b>{b}</b></div>)}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function WhoSection() {
  const [at, setAt] = useState(0);
  const onScroll = (e) => {
    const el = e.currentTarget;
    const max = el.scrollWidth - el.clientWidth;
    setAt(max > 0 ? Math.round((el.scrollLeft / max) * (WHO.length - 1)) : 0);
  };
  return (
    <section className="hl-wrap hl-sec" id="who">
      <h2 className="hl-h2 hl-wide">Made for people who host.</h2>
      <ul className="hl-swipe hl-who" onScroll={onScroll}>
        {WHO.map(([slot, alt, ey, h, list]) => (
          <li className="hl-wcard" key={slot}>
            <Photo slot={`who-${slot}`} alt={alt} className="hl-wphoto" />
            <div className="hl-wcard-body">
              <p className="hl-eyebrow hl-ey-card">{ey}</p>
              <h3>{h}</h3>
              <ul>
                {list.map((x) => <li key={x}><b aria-hidden="true">✓</b>{x}</li>)}
              </ul>
            </div>
          </li>
        ))}
      </ul>
      <div className="hl-who-dots" aria-hidden="true">
        {WHO.map((w, i) => <i key={w[0]} className={i === at ? "hl-on" : ""} />)}
      </div>
    </section>
  );
}

/* Pricing: three plans compared side by side; on phones the plan header stays pinned and each feature name sits above its three cells. */
const PLANS = [
  { name: "Starter", who: "Shortlets and guesthouses", month: "40,000", year: "400,000", short: ["40k", "400k"], rooms: 15, logins: 5 },
  { name: "Operations", who: "Hotels with a restaurant or bar", month: "85,000", year: "850,000", short: ["85k", "850k"], rooms: 40, logins: 15, popular: true },
  { name: "Complete", who: "Larger, busier hotels", month: "150,000", year: "1,500,000", short: ["150k", "1.5m"], rooms: 80, logins: 30 },
];
const ALL = [true, true, true], UPPER = [false, true, true], TOP = [false, false, true], EXTRA = ["Add-on", true, true];
const IN = "Included";
const same = (names, v) => names.map((n) => [n, v]);
const PRICE_SECTIONS = [
  { title: "What's included", openMobile: true, note: "Rooms, sales, stock, reports", open: true, rows: [
    ["Rooms", PLANS.map((p) => `Up to ${p.rooms}`)], ["Staff logins", PLANS.map((p) => String(p.logins))],
    ...same(["Walk-in bookings, check-in and check-out", "Billing and payments", "Food and drink sales", "Store and inventory", "Reports"], ALL),
    ...same(["Guest QR ordering and requests", "Kitchen screen for orders"], UPPER) ] },
  { title: "HR", openMobile: false, note: "Roster, leave, attendance", open: true, rows: same(["Staff records and departments", "Roster", "Leave management", "Attendance and clock-in", "Shift handover", "Salary advances"], EXTRA) },
  { title: "Accounting", openMobile: false, note: "Expenses, cash, supplier bills", open: true, rows: same(["Expenses and approvals", "Cash and petty cash", "Supplier bills", "End of day and money reports"], EXTRA) },
  { title: "Fill your hotel", openMobile: false, note: "Get more guests and bring past ones back", open: true, rows: same(["Enquiry tracking", "WhatsApp campaigns to past guests", "Opsra AI, answers about your hotel", "Staff tasks and performance", "₦15,000 message credit every month", "Priority support"], TOP) },
  { title: "Add-ons", openMobile: true, note: "From ₦5,000 a month", mobileTitle: "Add-ons, per month", open: true, rows: [
    ["Online booking page", ["₦15,000", IN, IN]], ["Housekeeping and mini-bar", ["₦15,000", IN, IN]], ["HR", ["₦15,000", IN, IN]], ["Accounting", ["₦15,000", IN, IN]], ["Chioma on WhatsApp", ["₦25,000", "₦25,000", IN]],
    ["10 extra rooms", "₦15,000 a month, on any plan"], ["Extra staff login", "₦5,000 a month, on any plan"] ] },
  { title: "Good to know", openMobile: false, note: "Setup, credit, larger hotels", open: false, rows: [
    ["Setup and training", "Not included. We agree this with you separately"], ["WhatsApp messages and AI replies", "Paid from prepaid credit"], ["Over 80 rooms or several properties", "Custom plan, from ₦250,000 a month"] ] },
];

const startHref = (p) => `/start/hotel?plan=hotel_${p.name.toLowerCase()}`;   // HOTEL-SIGNUP-1

function PriceCell({ v, narrow }) {
  if (v === true || (narrow && v === IN)) return <span className="hl-pr-yes" role="img" aria-label="Included">✓</span>;
  if (v === false) return <span className="hl-pr-no" role="img" aria-label="Not included">–</span>;
  if (narrow && v.startsWith("₦")) return <span className="hl-pr-amt">+{v.slice(1).replace(",000", "k")}</span>;
  return <span className={v === IN ? "hl-pr-inc" : v.startsWith("₦") || v === "Add-on" ? "hl-pr-amt" : "hl-pr-txt"}>{v}</span>;
}

function PlanHelp() {
  return (
    <div className="hl-pr-help">
      <h3>Not sure which plan fits?</h3>
      <p>Tell us how many rooms you have and whether you serve food or drinks. We'll tell you which plan to start on.</p>
      <a href={waHref(SALES_WA, "Hi, I'd like help choosing an Opsra Hospitality plan.")} target="_blank" rel="noopener noreferrer">Chat with us on WhatsApp</a>
    </div>
  );
}

function PricingSection({ demo, signup }) {
  const m = useNarrow();
  const [yearly, setYearly] = useState(false);
  const plan = (p) => (
    <>
      <div className="hl-pr-price"><b>₦{yearly ? p.year : p.month}</b><small>{yearly ? "/year" : "/month"}</small></div>
      <p className="hl-pr-setup">Setup and training not included</p>
      {signup
        ? <a className={"hl-pr-btn" + (p.popular ? " on" : "")} href={startHref(p)}>Get started</a>
        : <a className={"hl-pr-btn" + (p.popular ? " on" : "")} href={demo} target="_blank" rel="noopener noreferrer">Book a demo</a>}
    </>
  );
  return (
    <section className="hl-wrap hl-sec hl-pr" id="pricing">
      <div className="hl-pr-top">
        <div>
          <h2 className="hl-h2">Start with what you need. Add the rest later.</h2>
        </div>
        <div className="hl-pr-sw" role="group" aria-label="Billing period">
          <button type="button" aria-pressed={!yearly} onClick={() => setYearly(false)}>Monthly</button>
          <button type="button" aria-pressed={yearly} onClick={() => setYearly(true)}>Yearly <em>2 months free</em></button>
        </div>
      </div>
      {m ? (<>
        <div className="hl-pr-pin">
          {PLANS.map((p) => (
            <div key={p.name} className={"hl-pr-col" + (p.popular ? " on" : "")}>
              <div className="hl-pr-badge">{p.popular && <span className="hl-pr-pop">Popular</span>}</div>
              <h3>{p.name}</h3>
              <b>₦{p.short[yearly ? 1 : 0]}</b>
              <small>{yearly ? "/year" : "/month"}</small>
              <p className="hl-pr-setup">Setup and training not included</p>
              {signup
                ? <a className={"hl-pr-btn" + (p.popular ? " on" : "")} href={startHref(p)}>Get started</a>
                : <a className={"hl-pr-btn" + (p.popular ? " on" : "")} href={demo} target="_blank" rel="noopener noreferrer">Book demo</a>}
            </div>
          ))}
        </div>
        <PlanHelp />
      </>) : (
        <div className="hl-pr-row hl-pr-head">
          <PlanHelp />
          {PLANS.map((p) => (
            <div key={p.name} className={"hl-pr-plan" + (p.popular ? " on" : "")}>
              <div className="hl-pr-badge">{p.popular && <span className="hl-pr-pop">Most popular</span>}</div>
              <h3>{p.name}</h3>
              <p>{p.who}</p>
              {plan(p)}
            </div>
          ))}
        </div>
      )}
      {PRICE_SECTIONS.map((sec) => (
        <details key={sec.title} className="hl-pr-sec" open={m ? sec.openMobile : sec.open}>
          <summary><b>{m ? sec.mobileTitle || sec.title : sec.title}</b>{!m && <span>{sec.note}</span>}<i aria-hidden="true" /></summary>
          {sec.rows.map(([name, v]) => (
            <div key={name} className={m ? "hl-pr-mline" : "hl-pr-row hl-pr-line"}>
              <span>{name}</span>
              {!Array.isArray(v)
                ? <div className="hl-pr-span"><span className="hl-pr-amt">{v}</span></div>
                : m
                  ? <div className="hl-pr-cells">{v.map((x, i) => <div key={i} className={i === 1 ? "on" : ""}><PriceCell v={x} narrow /></div>)}</div>
                  : v.map((x, i) => <div key={i} className={i === 1 ? "on" : ""}><PriceCell v={x} /></div>)}
            </div>
          ))}
        </details>
      ))}
    </section>
  );
}

// Add each page link to href when available; an empty href shows the icon without a link.
const SOCIALS = [
  { name: "WhatsApp", href: "", d: "M4 20l1.3-4A8 8 0 1 1 8 18.7zM9 9c0 3 3 6 6 6l1-2-2.5-1-1 1c-1-.5-1.5-1-2-2l1-1-1-2.5z" },
  { name: "Instagram", href: "", d: "M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4zM8.5 12a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0M17 7h.01" },
  { name: "Facebook", href: "", d: "M14 21v-8h3l.5-4H14V7c0-1 .5-2 2-2h2V2h-3c-3 0-5 2-5 5v2H7v4h3v8" },
  { name: "TikTok", href: "", d: "M14 3v11a4 4 0 1 1-4-4M14 3c0 3 2 5 5 5" },
  { name: "LinkedIn", href: "", d: "M5 9v11M5 4v.01M10 20V9M10 13c0-5 9-6 9 1v6" },
];

function Logo({ light }) {
  return (
    <a className="hl-mark" href="/business" aria-label="Opsra Hospitality home">
      <svg width="34" height="34" viewBox="0 0 34 34" fill="none" aria-hidden="true">
        <rect x="1" y="1" width="32" height="32" rx="10" fill={light ? "#2467E3" : "#fff"} />
        <path
          d="M17 8c5 0 9 3.4 9 7.8 0 4.4-4 7.8-9 7.8-1 0-2-.1-2.9-.4L10 25l1-3.4C9.4 20.2 8 18.1 8 15.8 8 11.4 12 8 17 8z"
          stroke={light ? "#fff" : "#3E56B4"}
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
      </svg>
      <span className="hl-mark-txt">Opsra <span>Hospitality</span></span>
    </a>
  );
}

export default function HospitalityLandingPage() {
  const [partner] = useState(recallPartnerDetails);   // came from a partner's Setup Pack: offer the way back
  const [solid, setSolid] = useState(false);
  const [menu, setMenu] = useState(false);
  const [open, setOpen] = useState(0);
  const [form, setForm] = useState({ name: "", hotel: "", phone: "", rooms: "", fb: "Both" });

  const demo = waHref(SALES_WA, DEMO_MSG);
  // HOTEL-SIGNUP-1: "Get started" appears only while sign-up is open in Superadmin.
  const [signup, setSignup] = useState(false);
  useEffect(() => {
    let live = true;
    getHotelSignupInfo().then((d) => { if (live) setSignup(!!d?.open); }).catch(() => {});
    return () => { live = false; };
  }, []);

  // The section animations wait until the visitor scrolls to them.
  useEffect(() => {
    const els = document.querySelectorAll(".hl-anim");
    if (!("IntersectionObserver" in window)) {
      els.forEach((el) => el.classList.add("hl-in"));
      return undefined;
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) {
          e.target.classList.add("hl-in");
          io.unobserve(e.target);
        }
      });
    }, { threshold: 0.25 });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const prevTitle = document.title;
    document.title = TITLE;
    let metaDesc = document.querySelector('meta[name="description"]');
    const prevDesc = metaDesc ? metaDesc.getAttribute("content") : null;
    if (!metaDesc) {
      metaDesc = document.createElement("meta");
      metaDesc.setAttribute("name", "description");
      document.head.appendChild(metaDesc);
    }
    metaDesc.setAttribute("content", DESC);

    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@400;500;600;700&display=swap";
    document.head.appendChild(link);

    const ld = document.createElement("script");
    ld.type = "application/ld+json";
    ld.text = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: FAQ.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
    });
    document.head.appendChild(ld);

    const onScroll = () => setSolid(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      document.title = prevTitle;
      if (metaDesc && prevDesc !== null) metaDesc.setAttribute("content", prevDesc);
      link.remove();
      ld.remove();
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = (e) => {
    e.preventDefault();
    const lines = [
      "Hi, I'd like a demo of Opsra for my hotel or shortlet.",
      form.name && `Name: ${form.name}`,
      form.hotel && `Property: ${form.hotel}`,
      form.phone && `WhatsApp: ${form.phone}`,
      form.rooms && `Rooms: ${form.rooms}`,
      `Restaurant or bar: ${form.fb}`,
    ].filter(Boolean);
    window.open(waHref(SALES_WA, lines.join("\n")), "_blank", "noopener,noreferrer");
  };

  return (
    <div className="hl">
      <a className="hl-skip" href="#demo">Skip to the demo form</a>

      {/* ---------------- HERO ---------------- */}
      <div className="hl-hero">
        <header className={`hl-nav${solid ? " hl-solid" : ""}`}>
          {partner && (
            <a href={`/go/${encodeURIComponent(partner.code)}`} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 44, padding: "6px 16px", background: "#fff", color: "#17171A", fontSize: 14, fontWeight: 700, textDecoration: "none", textAlign: "center" }}>
              <span aria-hidden="true">←</span> Back to your Setup Pack{partner.name ? ` from ${partner.name}` : ""}
            </a>
          )}
          <div className="hl-wrap hl-nav-row">
            <Logo />
            <button type="button" className="hl-burger" aria-label={menu ? "Close menu" : "Open menu"} aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                {menu ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
              </svg>
            </button>
            <nav aria-label="Main" className={`hl-nav-links${menu ? " hl-open" : ""}`} onClick={() => setMenu(false)}>
              <a href="#product">Product</a>
              <a href="#journey">How it connects</a>
              <a href="#who">Who it's for</a>
              <a href="#pricing">Pricing</a>
              <a href="#faq">Questions</a>
              <a href="/">Log in</a>
              {signup && <a className="hl-btn hl-btn-blue hl-sm" href="/start/hotel">Get started</a>}
              <a className={"hl-btn hl-sm " + (signup ? "hl-btn-white" : "hl-btn-blue")} href={demo} target="_blank" rel="noopener noreferrer">Book a demo</a>
            </nav>
          </div>
        </header>

        <div className="hl-wrap hl-hero-grid">
          <h1>Run your hotel or shortlet from booking to checkout.</h1>
          <div className="hl-hero-copy">
            <p className="hl-lede">Take reservations, manage rooms and housekeeping, serve food and drinks, control stock and collect payments, all on one platform.</p>
            <div className="hl-cta-row">
              {signup && <a className="hl-btn hl-btn-blue" href="/start/hotel">Get started free</a>}
              <a className={"hl-btn " + (signup ? "hl-btn-white" : "hl-btn-blue")} href={demo} target="_blank" rel="noopener noreferrer">Book a demo</a>
              {!signup && <a className="hl-btn hl-btn-white" href="#journey">See how it works</a>}
            </div>
          </div>
          <div className="hl-devices">
            <div className="hl-monitor">
              <div className="hl-monitor-screen">
                <img src={IMG("hero-desktop")} alt="Opsra housekeeping screen showing which rooms are ready, dirty or being cleaned" width="1400" height="705" fetchPriority="high" />
              </div>
              <div className="hl-monitor-chin" />
              <div className="hl-monitor-neck" />
              <div className="hl-monitor-base" />
            </div>
            <div className="hl-phone">
              <i className="hl-phone-island" />
              <div className="hl-phone-screen">
                <img src={IMG("hero-phone")} alt="Opsra guest page with food, laundry, car wash and housekeeping options" width="485" height="931" />
              </div>
            </div>
          </div>
        </div>

        <section className="hl-strip" aria-label="Who Opsra is built for">
          <div className="hl-wrap hl-strip-row">
            <div className="hl-aud">
              {STRIP.map((s, i) => <span key={s}><svg className="hl-aud-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={STRIP_ICONS[i]} /></svg>{s}</span>)}
            </div>
          </div>
        </section>
      </div>

      <main>
        {/* ---------------- FIVE PLACES ---------------- */}
        <section className="hl-wrap hl-sec hl-one" id="product">
          <h2 className="hl-h2 hl-wide">Your business shouldn't live in five places.</h2>
          <div className="hl-five">
            <div className="hl-five-vis">
              <span className="hl-splash hl-splash-five" aria-hidden="true" />
              <span className="hl-five-floor" aria-hidden="true" />
              <img src="/images/hospitality-manager-busy.webp" alt="A hotel manager on the phone, juggling a notebook and a pile of receipts" width="520" height="1397" />
              {GATHER.map(([x, y], i) => (
                <div key={x} className={`hl-five-chip hl-five-c${i}`}><b>{x}</b><small>{y}</small></div>
              ))}
            </div>
            <svg className="hl-five-arrow" viewBox="0 0 48 24" fill="none" stroke="#2467E3" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2 12H45M34 2L45 12L34 22" />
            </svg>
            <div className="hl-five-rec">
              <div className="hl-five-head"><b>Room 204</b><span>Ms Ade · 3 nights</span></div>
              {GATHER.map(([, , t, x]) => (
                <div key={t} className="hl-five-row">
                  <i aria-hidden="true">✓</i>
                  <div><b>{t}</b><small>{x}</small></div>
                </div>
              ))}
            </div>
          </div>
          <p className="hl-charge"><b>You stay in charge.</b> Opsra shows you what's happening.</p>
        </section>

        <StaySection />

        <SlipsSection />

        <GuestSection />
        <TeamSection />

        {/* ---------------- OWNER ---------------- */}
        <OwnerSection />

        {/* ---------------- WHO ---------------- */}
        <WhoSection />

        {/* ---------------- STEPS ---------------- */}
        <section className="hl-wrap hl-sec hl-sw">
          <h2 className="hl-h2 hl-wide">Switching shouldn't stop your operations.</h2>
          <ol className="hl-sw-grid">
            {STEPS.map(([n, t, p, rows, done]) => (
              <li key={n}>
                <p className="hl-eyebrow hl-ey-card">Step {n}</p>
                <h3>{t}</h3>
                <p className="hl-sw-p">{p}</p>
                <div className="hl-sw-ui" aria-hidden="true">
                  {rows.map(([k, v]) => (
                    <div key={k}><span>{k}</span>{done ? <i>{v}</i> : <b>{v}</b>}</div>
                  ))}
                </div>
              </li>
            ))}
          </ol>
        </section>

        {/* ---------------- PRICING ---------------- */}
        <PricingSection demo={demo} signup={signup} />

        {/* ---------------- FAQ ---------------- */}
        <section className="hl-wrap hl-sec hl-fq" id="faq">
          <div className="hl-faq-box">
            <div className="hl-faq-side">
              <h2 className="hl-h2">Questions</h2>
              <p>Can't find what you're looking for? Send us a message and a person will reply.</p>
              <a href={waHref(SALES_WA, "Hi, I have a question about Opsra Hospitality.")} target="_blank" rel="noopener noreferrer">Chat with us on WhatsApp</a>
            </div>
            <div className="hl-faq">
              {FAQ.map(([q, a], i) => (
                <div key={q} className="hl-faq-item">
                  <button type="button" aria-expanded={open === i} onClick={() => setOpen(open === i ? -1 : i)}>
                    <span>{q}</span>
                    <i aria-hidden="true">{open === i ? "−" : "+"}</i>
                  </button>
                  {open === i && <p>{a}</p>}
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ---------------- CTA ---------------- */}
        <section className="hl-cta" id="demo">
          <div className="hl-wrap hl-cta-row2">
            <div className="hl-cta-copy">
              <h2>Let's get your operations in sync.</h2>
              <p>A 15-minute walkthrough. No obligation.</p>
            </div>
            <form className="hl-form" onSubmit={submit}>
              <label>Your name<input type="text" value={form.name} onChange={set("name")} autoComplete="name" /></label>
              <label>Hotel or shortlet name<input type="text" value={form.hotel} onChange={set("hotel")} autoComplete="organization" /></label>
              <label>WhatsApp number<input type="tel" value={form.phone} onChange={set("phone")} autoComplete="tel" /></label>
              <div className="hl-form-2">
                <label>Rooms<input type="text" inputMode="numeric" value={form.rooms} onChange={set("rooms")} /></label>
                <label>Restaurant or bar?
                  <select value={form.fb} onChange={set("fb")}>
                    <option>Both</option><option>Restaurant</option><option>Bar</option><option>Neither</option>
                  </select>
                </label>
              </div>
              <button type="submit" className="hl-btn hl-btn-blue">Book a demo</button>
              <small>This opens WhatsApp with your details ready to send.</small>
            </form>
          </div>
        </section>
      </main>

      {/* ---------------- FOOTER ---------------- */}
      <footer className="hl-foot">
        <div className="hl-wrap">
          <div className="hl-ft-top">
            <div className="hl-ft-brand">
              <Logo light />
              <p className="hl-ft-tag">Run your hotel or shortlet from booking to checkout.</p>
              <p className="hl-ft-desc">Connected tools for reservations, housekeeping, food and drinks, stock and payments.</p>
              <div className="hl-ft-btns">
                <a className="hl-ft-b1" href={demo} target="_blank" rel="noopener noreferrer">Book a demo</a>
                <a className="hl-ft-b2" href="/">Log in</a>
              </div>
            </div>
            <nav className="hl-ft-cols" aria-label="Footer">
              <div>
                <h4>Product</h4>
                <a href="#product">Reservations</a>
                <a href="#journey">Online booking</a>
                <a href="#journey">Housekeeping</a>
                <a href="#journey">Restaurant and bar</a>
                <a href="#saves">Stock control</a>
                <a href="#journey">Guest requests</a>
                <a href="#pricing">Reports</a>
              </div>
              <div>
                <h4>Who it's for</h4>
                <a href="#who">Hotels</a>
                <a href="#who">Restaurants</a>
                <a href="#who">Bars and lounges</a>
                <a href="#who">Shortlets</a>
              </div>
              <div>
                <h4>Company</h4>
                <a href="#pricing">Pricing</a>
                <a href="#faq">Questions</a>
                <a href={demo} target="_blank" rel="noopener noreferrer">Book a demo</a>
                <a href="/business">Opsra for service businesses</a>
              </div>
              <div>
                <h4>Legal</h4>
                <a href="/privacy">Privacy policy</a>
                <a href="/terms">Terms of service</a>
              </div>
            </nav>
          </div>
          <div className="hl-ft-contact">
            <div className="hl-ft-soc">
              {SOCIALS.map((x) => {
                const ic = <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={x.d} /></svg>;
                return x.href
                  ? <a key={x.name} href={x.href} aria-label={x.name} target="_blank" rel="noopener noreferrer">{ic}</a>
                  : <span key={x.name} title={x.name}>{ic}</span>;
              })}
            </div>
            <a href="mailto:info@opsra.com.ng">info@opsra.com.ng</a>
            <span>Lekki, Lagos, Nigeria</span>
          </div>
          <div className="hl-ft-bot">
            <span>&copy; {new Date().getFullYear()} Opsra. All rights reserved.</span>
            <span>WhatsApp is a trademark of Meta Platforms, Inc. Opsra is not affiliated with or endorsed by Meta.</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
