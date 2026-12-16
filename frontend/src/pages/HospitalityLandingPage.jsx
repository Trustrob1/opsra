/**
 * frontend/src/pages/HospitalityLandingPage.jsx
 * HOSP-LANDING-1 — public landing page for Opsra's hospitality product (hotels, restaurants, bars, serviced apartments, shortlets).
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
 *   hospitality-hero-phone.jpg        Opsra screenshot shown on the hero iPhone (about 1:1.92)
 *   hospitality-rooms.jpg [3:2]       hotel room, made up
 *   hospitality-kitchen.jpg [3:2]     chef plating food
 *   hospitality-bar.jpg [3:2]         bar shelves or stockroom
 *   hospitality-billing.jpg [3:2]     reception, guest paying
 *   hospitality-stockroom.jpg [3:2]   storekeeper counting stock (dark section)
 *   hospitality-arrival.jpg [4:5]     guest arriving at the lobby (journey)
 *   hospitality-owner.jpg [4:5]       owner reviewing on a phone
 *   hospitality-who-hotel.jpg, -restaurant.jpg, -bar.jpg, -apartment.jpg [4:3]
 *   hospitality-shot-reservations.jpg, -housekeeping.jpg, -restaurant.jpg, -inventory.jpg, -billing.jpg, -reports.jpg [16:10]
 *     real Opsra screenshots for the department explorer. Use screenshots with no real guest names or amounts unless you have permission.
 *
 * The bottle example is labelled as an illustration. No testimonials, prices or numbers about customers are claimed.
 */
import { useEffect, useState } from "react";
import "./HospitalityLandingPage.css";

const SALES_WA = "2348056055896";
const waHref = (num, text) => `https://wa.me/${num}?text=${encodeURIComponent(text)}`;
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
function Icon({ name }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

// A photo slot: shows the photo when the file exists, otherwise nothing (the CSS closes the gap).
function Photo({ slot, alt, className = "" }) {
  const [bad, setBad] = useState(false);
  if (bad) return null;
  return <img className={`hl-img ${className}`} src={IMG(slot)} alt={alt} onError={() => setBad(true)} />;
}

const GUEST = [
  ["Online booking", "Guests pick their dates and book from your own booking page, your website or a link on Instagram."],
  ["Room QR ordering", "A code in each room opens your menu with photos. The order goes to the kitchen and onto the guest's bill."],
  ["Guest services", "Laundry, car wash, airport pickup, housekeeping or a broken AC, requested from the guest's phone."],
  ["Live kitchen orders", "See what's being prepared, what's ready and what's running late, in the kitchen and at the bar."],
];

// The hero animation: a guest orders on the phone and these three updates follow.
const HERO_STEPS = [
  ["New order from Room 204", "Grilled fish and 2 drinks"],
  ["Kitchen is preparing it", "Stock updated"],
  ["₦18,500 added to the bill", "Ready for checkout"],
];

const STRIP = ["Hotels", "Restaurants", "Bars and lounges", "Serviced apartments", "Shortlets"];

const SCATTER = [
  ["Bookings", "in a notebook"],
  ["Room status", "in someone's head"],
  ["Orders", "on paper"],
  ["Stock", "in the store book"],
  ["Bills", "in the till"],
];

const RECORD = [
  ["booking", "blue", "Booking", "Confirmed, 2 nights"],
  ["room", "green", "Room", "Cleaned and ready"],
  ["order", "orange", "Order", "Dinner sent to the kitchen"],
  ["stock", "purple", "Stock", "Ingredients deducted"],
  ["bill", "red", "Bill", "Charged to the room"],
];

const CONTROL = [
  ["rooms", "blue", "Hotel room, made up", "Photo: hotel room, made up", "ROOMS", "Every room, accounted for", "Bookings, check-ins and bills match up."],
  ["kitchen", "green", "Chef plating a dish", "Photo: chef plating jollof rice", "KITCHEN", "Every dish, costed", "Recipes show what each plate really costs."],
  ["bar", "orange", "Hotel bar shelves", "Photo: bar shelves or stockroom", "STORE", "Every bottle, counted", "Stock moves are recorded, so gaps show."],
  ["billing", "purple", "Guest paying at reception", "Photo: reception, guest paying", "BILLING", "Every charge, on the bill", "Room and restaurant charges meet on one folio."],
];

const BOTTLES = [
  ["35 sold", false],
  ["10 for an event", false],
  ["5 complimentary", false],
  ["50 should remain", false],
  ["43 counted", false],
  ["7 to investigate", true],
];

const JOURNEY = [
  ["01", "blue", "Books", "Reservation recorded."],
  ["02", "green", "Room readied", "Housekeeping marks it clean."],
  ["03", "orange", "Checks in", "Reception assigns the room."],
  ["04", "purple", "Orders dinner", "Kitchen gets it. Stock updates."],
  ["05", "red", "Pays", "Charges meet on one bill."],
  ["06", "dark", "You see it all", "Sales and stock, in reports."],
];

const TABS = [
  ["reservations", "Reservations", "Every booking and guest in one calendar.", ["Walk-in and online bookings", "One folio per stay", "WhatsApp confirmations"]],
  ["housekeeping", "Housekeeping", "Know which rooms are ready, right now.", ["Dirty, cleaning, to inspect", "Phone checklists for staff", "Issues can block a room"]],
  ["restaurant", "Restaurant and bar", "Orders from table to kitchen to bill.", ["Table, bar and room service orders", "Recipe costing per dish", "Charge a meal to the room"]],
  ["inventory", "Inventory", "Stock by location, down to the ingredient.", ["Main store, kitchen, bar", "Purchase orders and counts", "Wastage and expiry tracking"]],
  ["billing", "Billing", "Bills, payments and receipts that match.", ["Numbered receipts", "Payments by method", "End-of-day close"]],
  ["reports", "Reports", "A clear picture without chasing staff.", ["Sales and stock reports", "Daily totals", "Access set by role"]],
];

const OWNER_ROWS = ["Sales for the day", "Which rooms are ready", "What's running low in stock"];

const WHO = [
  ["hotel", "Boutique hotel", "HOTELS", "Run the front desk and every floor from one screen.", ["Reservations and check-in", "Housekeeping", "One bill per stay"]],
  ["restaurant", "Hotel restaurant", "HOTEL RESTAURANTS", "Take orders and know what each plate costs you.", ["Table and room service orders", "Recipe costing", "Charge to the room"]],
  ["bar", "Lounge bar", "BARS AND LOUNGES", "Sell drinks and keep count of every bottle.", ["Bar orders", "Stock counts", "Daily close"]],
  ["apartment", "Serviced apartment", "APARTMENTS AND SHORTLETS", "Fill your units and look after guests from your phone.", ["Online booking", "Guest requests", "Cleaning jobs"]],
];

const STEPS = [
  ["1", "We learn your business", "How you run things today."],
  ["2", "We set it up", "Rooms, menus, stock."],
  ["3", "We train your team", "Each person, their own workflow."],
];

const FAQ = [
  ["What is Opsra?", "One platform to run a hotel or shortlet end to end: reservations, rooms, housekeeping, food and drinks, stock and payments. You use the parts you need."],
  ["Does it cover my restaurant and bar?", "Yes. Menus, orders, recipe costing, stock and billing are built in."],
  ["Will my staff need training?", "We train each team on the workflows they use."],
  ["How much does it cost?", "It depends on the size of your hotel or shortlet. Book a demo and we'll agree a plan with you."],
  ["How do we start?", "Book a 15-minute walkthrough. We'll show you the platform on your own workflows."],
];

function Logo({ light }) {
  return (
    <a className="hl-mark" href="/business" aria-label="Opsra home">
      <svg width="34" height="34" viewBox="0 0 34 34" fill="none" aria-hidden="true">
        <rect x="1" y="1" width="32" height="32" rx="10" fill={light ? "#2467E3" : "#fff"} />
        <path
          d="M17 8c5 0 9 3.4 9 7.8 0 4.4-4 7.8-9 7.8-1 0-2-.1-2.9-.4L10 25l1-3.4C9.4 20.2 8 18.1 8 15.8 8 11.4 12 8 17 8z"
          stroke={light ? "#fff" : "#3E56B4"}
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
      </svg>
      Opsra
    </a>
  );
}

export default function HospitalityLandingPage() {
  const [solid, setSolid] = useState(false);
  const [menu, setMenu] = useState(false);
  const [tab, setTab] = useState("housekeeping");
  const [open, setOpen] = useState(0);
  const [form, setForm] = useState({ name: "", hotel: "", phone: "", rooms: "", fb: "Both" });

  const demo = waHref(SALES_WA, DEMO_MSG);
  const cur = TABS.find((t) => t[0] === tab) || TABS[0];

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
              <a href="#faq">Questions</a>
              <a href="/">Log in</a>
              <a className="hl-btn hl-btn-blue hl-sm" href={demo} target="_blank" rel="noopener noreferrer">Book a demo</a>
            </nav>
          </div>
        </header>

        <div className="hl-wrap hl-hero-grid">
          <h1>Run your hotel or shortlet from booking to checkout.</h1>
          <div className="hl-hero-copy">
            <p className="hl-lede">Take reservations, manage rooms and housekeeping, serve food and drinks, control stock and collect payments, all on one platform.</p>
            <div className="hl-cta-row">
              <a className="hl-btn hl-btn-blue" href={demo} target="_blank" rel="noopener noreferrer">Book a demo</a>
              <a className="hl-btn hl-btn-white" href="#journey">See how it works</a>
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
              <i className="hl-tap" aria-hidden="true" />
              <div className="hl-phone-screen">
                <img src={IMG("hero-phone")} alt="Opsra guest page with food, laundry, car wash and housekeeping options" width="485" height="931" />
              </div>
            </div>
            <i className="hl-dot" aria-hidden="true" />
            <div className="hl-toasts" aria-hidden="true">
              {HERO_STEPS.map(([t, sub], i) => (
                <div key={t} className={`hl-toast hl-toast${i + 1}`}>
                  <i>{i + 1}</i>
                  <span><b>{t}</b><small>{sub}</small></span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <section className="hl-strip" aria-label="Who Opsra is built for">
          <div className="hl-wrap hl-strip-row">
            <p className="hl-eyebrow">Built for</p>
            <div className="hl-aud">
              {STRIP.map((s) => <span key={s}>{s}</span>)}
            </div>
          </div>
        </section>
      </div>

      <main>
        {/* ---------------- FIVE PLACES ---------------- */}
        <section className="hl-wrap hl-sec" id="product">
          <p className="hl-eyebrow hl-blue">One place</p>
          <h2 className="hl-h2 hl-wide">Your business shouldn't live in five places.</h2>
          <div className="hl-band">
            <div className="hl-scatter">
              {SCATTER.map(([a, b], i) => (
                <div key={a} className={`hl-scat hl-scat-${i}`}><b>{a}</b><span>{b}</span></div>
              ))}
            </div>
            <svg className="hl-arrow" viewBox="0 0 64 24" aria-hidden="true"><path d="M2 12h54M48 5l8 7-8 7" fill="none" stroke="#2467e3" strokeWidth="2" strokeDasharray="4 4" strokeLinecap="round" /></svg>
            <div className="hl-record">
              <div className="hl-rec-head"><b>Room 204</b><span>Checked in</span></div>
              {RECORD.map(([ic, tone, t, s]) => (
                <div className="hl-rec-row" key={t}>
                  <i className={`hl-ic hl-t-${tone}`}><Icon name={ic} /></i>
                  <div><b>{t}</b><small>{s}</small></div>
                  <em aria-hidden="true">✓</em>
                </div>
              ))}
              <p className="hl-rec-foot">One record. Everything in it.</p>
            </div>
          </div>
          <p className="hl-charge">You stay in charge. Opsra shows you what's happening.</p>
        </section>

        {/* ---------------- CONTROL ---------------- */}
        <section className="hl-wrap hl-sec">
          <h2 className="hl-h2 hl-wide">Know where every naira goes.</h2>
          <ul className="hl-swipe hl-ctl">
            {CONTROL.map(([slot, tone, alt, label, ey, h, p]) => (
              <li className="hl-ccard" key={slot}>
                <Photo slot={slot} alt={alt} label={label} tone={tone} className="hl-r32" />
                <div className="hl-ccard-body">
                  <p className={`hl-eyebrow hl-c-${tone}`}>{ey}</p>
                  <h3>{h}</h3>
                  <p>{p}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        {/* ---------------- DARK: BOTTLES ---------------- */}
        <section className="hl-dark">
          <div className="hl-wrap hl-dark-row">
            <div className="hl-dark-copy">
              <p className="hl-eyebrow hl-orange">An example</p>
              <h2>100 bottles in. 43 on the shelf.</h2>
              <p className="hl-dark-lede">Where did 7 go? Opsra helps you find out.</p>
              <div className="hl-pills">
                {BOTTLES.map(([t, hot]) => <span key={t} className={hot ? "hl-pill-hot" : ""}>{t}</span>)}
              </div>
              <p className="hl-dark-note">Illustrative example, not customer data.</p>
            </div>
            <div className="hl-dark-photo">
              <Photo slot="stockroom" alt="A storekeeper counting stock in a hotel stockroom" label="Photo: storekeeper counting stock (3:2)" tone="dark" className="hl-r32 hl-round-lg" />
            </div>
          </div>
        </section>

        {/* ---------------- JOURNEY ---------------- */}
        <section className="hl-wrap hl-sec" id="journey">
          <p className="hl-eyebrow hl-blue">How it connects</p>
          <h2 className="hl-h2 hl-wide">One guest. One journey.</h2>
          <div className="hl-jrow">
            <div className="hl-jphoto">
              <Photo slot="arrival" alt="A guest arriving at the hotel lobby" label="Photo: guest arriving at the lobby (4:5)" className="hl-r45 hl-round-xl hl-jimg" />
            </div>
            <ol className="hl-jtiles">
              {JOURNEY.map(([n, tone, t, p]) => (
                <li key={n} className={`hl-jt hl-t-${tone}`}>
                  <span>{n}</span>
                  <h3>{t}</h3>
                  <p>{p}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ---------------- GUEST-FACING ---------------- */}
        <section className="hl-wrap hl-sec">
          <p className="hl-eyebrow hl-blue">For your guests</p>
          <h2 className="hl-h2 hl-wide">Fewer calls to reception. More orders.</h2>
          <ul className="hl-guest">
            {GUEST.map(([t, p]) => (
              <li key={t}><h3>{t}</h3><p>{p}</p></li>
            ))}
          </ul>
        </section>

        {/* ---------------- EXPLORER ---------------- */}
        <section className="hl-wrap hl-sec">
          <h2 className="hl-h2 hl-wide">Everything your team needs.</h2>
          <div className="hl-tabs" role="tablist" aria-label="Opsra departments">
            {TABS.map(([id, label]) => (
              <button key={id} role="tab" type="button" aria-selected={tab === id} className={tab === id ? "hl-on" : ""} onClick={() => setTab(id)}>
                {label}
              </button>
            ))}
          </div>
          <div className="hl-panel" role="tabpanel">
            <div className={`hl-panel-shot${cur[0] === "restaurant" ? " hl-shot-phone" : ""}`}>
              <Photo key={cur[0]} slot={`shot-${cur[0]}`} alt={`Opsra ${cur[1]} screen`} label={`Screenshot: ${cur[1]} (16:10)`} className="hl-r1610 hl-round-md" />
            </div>
            <div className="hl-panel-copy">
              <h3>{cur[1]}</h3>
              <p>{cur[2]}</p>
              <ul>
                {cur[3].map((x) => <li key={x}><b aria-hidden="true">✓</b>{x}</li>)}
              </ul>
            </div>
          </div>
        </section>

        {/* ---------------- OWNER ---------------- */}
        <section className="hl-wrap hl-sec">
          <div className="hl-owner">
            <div className="hl-owner-photo">
              <Photo slot="owner" alt="A hotel owner reviewing information on a phone" label="Photo: owner reviewing on phone (4:5)" tone="white" className="hl-r45 hl-round-lg hl-oimg" />
            </div>
            <div className="hl-owner-copy">
              <p className="hl-eyebrow hl-blue-deep">For owners and managers</p>
              <h2>Can't be everywhere? You'll still know.</h2>
              <div className="hl-owner-rows">
                {OWNER_ROWS.map((r) => <div key={r}>{r}</div>)}
              </div>
            </div>
          </div>
        </section>

        {/* ---------------- WHO ---------------- */}
        <section className="hl-wrap hl-sec" id="who">
          <h2 className="hl-h2 hl-wide">Made for people who host.</h2>
          <ul className="hl-swipe hl-who">
            {WHO.map(([slot, alt, ey, h, list]) => (
              <li className="hl-wcard" key={slot}>
                <Photo slot={`who-${slot}`} alt={alt} className="hl-r43" />
                <div className="hl-wcard-body">
                  <p className="hl-eyebrow hl-blue">{ey}</p>
                  <h3>{h}</h3>
                  <ul>
                    {list.map((x) => <li key={x}><b aria-hidden="true">✓</b>{x}</li>)}
                  </ul>
                </div>
              </li>
            ))}
          </ul>
        </section>

        {/* ---------------- STEPS ---------------- */}
        <section className="hl-wrap hl-sec">
          <h2 className="hl-h2 hl-wide">Switching shouldn't stop your operations.</h2>
          <ol className="hl-steps">
            {STEPS.map(([n, t, p]) => (
              <li key={n}>
                <span>{n}</span>
                <div><h3>{t}</h3><p>{p}</p></div>
              </li>
            ))}
          </ol>
        </section>

        {/* ---------------- FAQ ---------------- */}
        <section className="hl-wrap hl-sec" id="faq">
          <div className="hl-faq-box">
            <h2 className="hl-h2">Questions</h2>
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
          <div className="hl-foot-row">
            <Logo light />
            <nav aria-label="Footer">
              <a href="#product">Product</a>
              <a href="#who">Who it's for</a>
              <a href="#faq">Questions</a>
              <a href="/business">Opsra for service businesses</a>
              <a href="/privacy">Privacy</a>
              <a href="/terms">Terms</a>
            </nav>
          </div>
          <p className="hl-legal">WhatsApp is a trademark of Meta Platforms, Inc. Opsra is not affiliated with or endorsed by Meta.</p>
        </div>
      </footer>
    </div>
  );
}
