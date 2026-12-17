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
 *   hospitality-checkout.jpg [16:9]   guest paying at the front desk (section "Know where every naira goes"; people left, clear space right)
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
import { useEffect, useState, useRef } from "react";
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

const STRIP_ICONS = [
  "M2 20V8a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12M2 17h20M4 10V4a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v6M12 6v4",
  "M3 2v7a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2V2M7 2v20M21 15V2a5 5 0 0 0-5 5v6a2 2 0 0 0 2 2h3zm0 0v7",
  "M8 22h8M12 11v11M19 3l-7 8-7-8z",
  "M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18zM6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2M10 6h4M10 10h4M10 14h4M10 18h4",
  "M15.5 7.5l2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4M21 2l-9.6 9.6M13 15.5a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0z",
];
const STRIP = ["Hotels", "Restaurants", "Bars and lounges", "Serviced apartments", "Shortlets"];

const GATHER = [
  ["Bookings", "in a notebook", "New booking", "Room 204, 3 nights"],
  ["Room status", "in someone's head", "Room is ready", "Cleaned and inspected"],
  ["Orders", "on paper", "Dinner ordered", "Sent to the kitchen"],
  ["Stock", "in the store book", "Stock updated", "2 drinks deducted"],
  ["Bills", "in the till", "Bill settled", "₦258,500 paid"],
];

const BILL = [
  ["Rooms", "Room 204, 3 nights", "₦240,000"],
  ["Kitchen", "Grilled fish", "₦18,500"],
  ["Store", "2 drinks from the bar", "₦9,000"],
  ["Billing", "Laundry", "₦6,500"],
];

const BOTTLES = [
  ["100", "received"],
  ["35", "sold"],
  ["10", "for an event"],
  ["5", "complimentary"],
  ["50", "should be on the shelf"],
  ["43", "actually counted"],
  ["7", "to investigate"],
];
const bottleKind = (k) => (k < 35 ? "sold" : k < 45 ? "ev" : k < 50 ? "co" : k < 93 ? "ok" : "miss");

const JOURNEY = [
  { t: "Books", c: "#2467E3", lit: { front: [0, "New booking for Room 204"] }, guest: ["front", "front", "front"] },
  { t: "Room readied", c: "#1C9A5E", lit: { house: [0, "Room 204 is clean"], room: [2, "Ready for guest"] }, link: "house-room", guest: [null, null, null] },
  { t: "Checks in", c: "#E08A2E", lit: { front: [0, "Checking in Mr Ade"], room: [2, "Mr Ade has arrived"] }, link: "front-room", guest: ["front", "front", "room"] },
  { t: "Orders dinner", c: "#7C5CE0", lit: { kitchen: [0, "Grilled fish and 2 drinks"], store: [2, "2 drinks off stock"] }, link: "kitchen-store", guest: ["room", "room", "room"] },
  { t: "Pays", c: "#DC4B4F", lit: { front: [0, "₦274,000 paid"] }, guest: ["front", "front", "front"] },
  { t: "You see it all", c: "#17171A", lit: { office: [0, "Today: 18 rooms sold"] }, guest: [null, null, null] },
];
const PLACES = [["front", "Front desk"], ["room", "Room 204"], ["house", "Housekeeping"], ["office", "Your office"], ["store", "Store"], ["kitchen", "Kitchen"]];

function JourneyPlan() {
  const ref = useRef(null);
  const [step, setStep] = useState(0);
  const [phase, setPhase] = useState(0);
  const [run, setRun] = useState(0);
  const [visible, setVisible] = useState(false);
  const [still, setStill] = useState(false);

  useEffect(() => {
    if (window.matchMedia) setStill(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    const el = ref.current;
    if (!el || !("IntersectionObserver" in window)) { setVisible(true); return undefined; }
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (still) { setPhase(2); return undefined; }
    if (!visible) return undefined;
    setPhase(0);
    const timers = [
      setTimeout(() => setPhase(1), 600),
      setTimeout(() => setPhase(2), 1300),
      setTimeout(() => { setStep((s) => (s + 1) % JOURNEY.length); setPhase(0); }, 3400),
    ];
    return () => timers.forEach(clearTimeout);
  }, [step, run, visible, still]);

  const cur = JOURNEY[step];
  const guest = cur.guest[phase];
  const jump = (i) => { setStep(i); setPhase(still ? 2 : 0); setRun((r) => r + 1); };
  return (
    <div ref={ref} className="hl-jp" style={{ "--jc": cur.c }}>
      <div className="hl-jp-nav" role="group" aria-label="Steps in the guest's stay">
        {JOURNEY.map((s, i) => (
          <button key={s.t} type="button" className={i === step ? "hl-on" : ""} aria-pressed={i === step} onClick={() => jump(i)}>{s.t}</button>
        ))}
      </div>
      <div className="hl-jp-plan">
        {PLACES.map(([id, name]) => {
          const lit = cur.lit[id];
          const on = lit && phase >= lit[0];
          return (
            <div key={id} className={`hl-jp-cell hl-jp-${id}${on ? " hl-on" : ""}${step === 5 && id !== "office" && phase >= 1 ? " hl-soft" : ""}`}>
              <span className="hl-jp-name">{name}</span>
              <div className="hl-jp-msg" aria-hidden={!on}>
                {lit && <><i>{step + 1} · {cur.t}</i><b>{lit[1]}</b></>}
              </div>
              {cur.link && cur.link.startsWith(id + "-") && phase >= 1 && (
                <span key={`${step}-${run}`} className={`hl-jp-link hl-jp-l-${cur.link}`} aria-hidden="true"><s /></span>
              )}
            </div>
          );
        })}
        <span className={`hl-jp-guest hl-jp-at-${guest || "none"}`} aria-hidden="true">Mr Ade</span>
      </div>
    </div>
  );
}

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
            <div className="hl-aud">
              {STRIP.map((s, i) => <span key={s}><svg className="hl-aud-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={STRIP_ICONS[i]} /></svg>{s}</span>)}
            </div>
          </div>
        </section>
      </div>

      <main>
        {/* ---------------- FIVE PLACES ---------------- */}
        <section className="hl-wrap hl-sec" id="product">
          <p className="hl-eyebrow hl-blue">One place</p>
          <h2 className="hl-h2 hl-wide">Your business shouldn't live in five places.</h2>
          <div className="hl-anim hl-gather">
            {GATHER.map(([a, b], i) => (
              <div key={a} className={`hl-gchip hl-gchip-${i}`}><b>{a}</b><small>{b}</small></div>
            ))}
            <div className="hl-grec">
              <div className="hl-grec-head"><b>Room 204</b><span>All in one place</span></div>
              {GATHER.map(([, , t, x], i) => (
                <div key={t} className={`hl-grow hl-grow-${i}`}>
                  <i aria-hidden="true">✓</i>
                  <div><b>{t}</b><small>{x}</small></div>
                </div>
              ))}
            </div>
          </div>
          <p className="hl-charge">You stay in charge. Opsra shows you what's happening.</p>
        </section>

        {/* ---------------- MONEY ---------------- */}
        <section className="hl-wrap hl-sec hl-anim hl-money">
          <div className="hl-money-head">
            <div>
              <p className="hl-eyebrow hl-blue">Your money</p>
              <h2 className="hl-h2">Know where every naira goes.</h2>
            </div>
            <div className="hl-money-tags">
              {BILL.map(([tag], i) => <span key={tag} className={`hl-mtag hl-mtag-${i}`}>{tag}</span>)}
            </div>
          </div>
          <div className="hl-money-stage">
            <div className="hl-money-photo">
              <img src="/images/hospitality-checkout.jpg" alt="A guest paying by card at a hotel front desk" width="1672" height="941" loading="lazy" />
            </div>
            <div className="hl-bill">
              <h3>Guest bill</h3>
              <p>Mr Ade, Room 204</p>
              {BILL.map(([tag, d, a], i) => (
                <div key={tag} className={`hl-bline hl-bline-${i}`}><span>{d}</span><b>{a}</b></div>
              ))}
              <div className="hl-btotal"><span>Total</span><b>₦274,000</b></div>
              <div className="hl-bpaid">✓ Paid in full</div>
            </div>
            <div className="hl-bflag">
              <i aria-hidden="true">!</i>
              <div>
                <b>₦45,000 from last night hasn't been paid</b>
                <small>Room 112 checked out at 7:52am with food and drinks still on the bill.</small>
              </div>
            </div>
          </div>
          <p className="hl-money-note">Illustrative figures.</p>
        </section>

        {/* ---------------- DARK: BOTTLES ---------------- */}
        <section className="hl-dark hl-anim">
          <div className="hl-wrap hl-btl">
            <div className="hl-btl-head">
              <p className="hl-eyebrow hl-orange">An example</p>
              <h2>100 bottles in. <span>43 on the shelf.</span></h2>
              <p className="hl-dark-lede">Where did 7 go? Opsra helps you find out.</p>
            </div>
            <div className="hl-btl-grid" aria-hidden="true">
              {Array.from({ length: 100 }, (_, k) => <i key={k} className={`hl-b-${bottleKind(k)}`} />)}
            </div>
            <ul className="hl-btl-rows">
              {BOTTLES.map(([n, t], i) => (
                <li key={t} className={`hl-btl-r${i}`}><b>{n}</b><span>{t}</span></li>
              ))}
            </ul>
            <p className="hl-dark-note">Illustrative example, not customer data.</p>
          </div>
        </section>

        {/* ---------------- JOURNEY ---------------- */}
        <section className="hl-wrap hl-sec" id="journey">
          <p className="hl-eyebrow hl-blue">How it connects</p>
          <h2 className="hl-h2 hl-wide">One guest. One journey.</h2>
          <JourneyPlan />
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
