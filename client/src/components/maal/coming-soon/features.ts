// Per-feature config for the shared ComingSoonPage (v3, 2026-11-23).
// Copy rules: Maal's own words, Australian English, no dates, no prices, no
// provider or partner names, never claim the feature exists yet. Credit score
// copy must not suggest Maal offers credit or loans. Estate planning uses
// Australian terms only. `key` is what POST /feedback records as
// `[service-interest] <key>` and names the optional hero photo
// client/public/images/coming-soon/<key>.jpg.

import {
  Gauge, Lightbulb, ShieldCheck, CalendarClock, ChartColumn, Receipt, ScrollText, Users, FolderLock,
  Target, MessageCircle, ListChecks, FileText, CalendarCheck, ScanSearch, BellRing, KeyRound,
  Coins, BookOpen, type LucideIcon,
} from "lucide-react";

export type ComingSoonKey =
  | "credit-score" | "equity" | "id-protection";

export type Benefit = { icon: LucideIcon; title: string; text: string };
export type Faq = { q: string; a: string };
/** Hero texture mood: deep base + three tones for the CSS fallback texture. */
export type Mood = { base: string; a: string; b: string; c: string };

export type Photo = {
  /** Intrinsic size of the 1600w file (the 900w file keeps the same ratio). */
  width: number; height: number;
  /** CSS object-position focal point. */
  position?: string;
  credit: { name: string; url: string };
};

export type Session = { length: string; blurb: string; points: string[] };
export type Plan = { name: string; blurb: string; points: { label: string; included: boolean }[] };
export type TableSection = { label: string; rows: { label: string; cells: boolean[] }[] };

export type Preview =
  | { kind: "credit"; score: number; band: string; marker: number; change: string }
  | { kind: "equity"; company: string; price: string; valuation: string; grants: { name: string; type: string; total: string; vested: string }[] }
  | { kind: "sessions"; sessions: Session[] }
  | { kind: "plans"; plans: Plan[] }
  | { kind: "tax"; label?: string; year: string; rows: { label: string; value: string; strong?: boolean }[]; note: string }
  | { kind: "id"; rows: { item: string; status: string; alert?: boolean }[] };

export type ComingSoonFeature = {
  key: ComingSoonKey;
  /** Page title in the header bar. */
  title: string;
  /** Lora headline: `italic` is the first word, set in italic. */
  headline: { italic: string; rest: string };
  /** Supporting text, shown as two lines on wide screens. */
  lines: [string, string];
  /** Small reassurance line under the button. */
  reassurance: string;
  mood: Mood;
  /** Hero photo (client/public/images/coming-soon/<key>.jpg + <key>-900.jpg), Unsplash Licence.
   *  Omit it and the hero shows the CSS texture built from `mood`. */
  photo?: Photo;
  preview: Preview;
  benefits: [Benefit, Benefit, Benefit];
  /** Estate planning only: tier comparison. */
  table?: { columns: string[]; sections: TableSection[] };
  faqs: Faq[];
};

const LAUNCH: Faq = {
  q: "When will it be ready?",
  a: "We don't have a date to share yet. Tap Coming soon and we'll let you know as soon as it's ready.",
};
const COST: Faq = {
  q: "What will it cost?",
  a: "Pricing will be shared before launch. Joining the waitlist is free and doesn't commit you to anything.",
};
const dataFaq = (what: string): Faq => ({
  q: "How will my data be handled?",
  a: `Only the details you choose to share would be used, and only to ${what}. We'll set out exactly how before launch.`,
});
const FREE = "Free to join the waitlist.";

export const COMING_SOON: Record<ComingSoonKey, ComingSoonFeature> = {
  "credit-score": {
    key: "credit-score",
    title: "Credit score",
    headline: { italic: "Understand", rest: "your credit score" },
    lines: ["See where your score sits and what moves it,", "right next to the rest of your money."],
    reassurance: FREE,
    mood: { base: "#2A1306", a: "#C9762B", b: "#8A3E12", c: "#F0B46A" },
    photo: { width: 1600, height: 899, credit: { name: "Lydia Verbeke", url: "https://unsplash.com/photos/aXBewnSyz7c" } },
    preview: { kind: "credit", score: 742, band: "Good", marker: 3, change: "+12 since last month" },
    benefits: [
      { icon: Gauge, title: "Your score in one place", text: "Check where your credit score sits without leaving HelloMaal." },
      { icon: Lightbulb, title: "Know what moves it", text: "Plain-English notes on the habits that lift or lower a score." },
      { icon: ShieldCheck, title: "Your permission first", text: "Nothing is checked unless you ask, and we'll explain how checks work." },
    ],
    faqs: [
      LAUNCH,
      { q: "Will HelloMaal offer loans or credit?", a: "No. HelloMaal doesn't offer credit or loans. This is about understanding your score and looking after it." },
      { q: "Will checking lower my score?", a: "We'll explain exactly how checks work before launch, and nothing will be checked without your permission." },
      COST,
      dataFaq("show your score"),
    ],
  },
  equity: {
    key: "equity",
    title: "Equity",
    headline: { italic: "Understand", rest: "your shares and options" },
    lines: ["Follow your vesting, see what your grants are worth", "and plan around what's still to come."],
    reassurance: FREE,
    mood: { base: "#0C1520", a: "#4E6A86", b: "#22344A", c: "#B9C7D4" },
    photo: { width: 1600, height: 899, credit: { name: "Wilhelm Gunkel", url: "https://unsplash.com/photos/NX08eFxkKJQ" } },
    preview: {
      kind: "equity", company: "Kestrel Robotics", price: "$4.20", valuation: "$3.85",
      grants: [
        { name: "Grant A", type: "Options", total: "20,000 options", vested: "5,000 vested" },
        { name: "Grant B", type: "Rights", total: "8,000 rights", vested: "2,000 vested" },
      ],
    },
    benefits: [
      { icon: CalendarClock, title: "Vesting at a glance", text: "See what has vested, what's next and when it lands." },
      { icon: ChartColumn, title: "What it's worth", text: "Your grants alongside your net worth, only if you choose to count them." },
      { icon: Receipt, title: "The tax side", text: "Learn how employee share schemes are generally taxed in Australia." },
    ],
    faqs: [
      LAUNCH,
      { q: "Which plans will it cover?", a: "We're designing it around the employee share schemes, options and rights common in Australia. We'll confirm details before launch." },
      { q: "Will it count in my net worth?", a: "Only if you want it to. Unvested equity can change a lot, so you'll choose what's included." },
      dataFaq("show your equity"),
      COST,
    ],
  },
  "id-protection": {
    key: "id-protection",
    title: "ID protection",
    headline: { italic: "Protect", rest: "your identity" },
    lines: ["Watch for your details in known data breaches", "and get clear steps on what to do next."],
    reassurance: FREE,
    mood: { base: "#0D0F1E", a: "#4A4F9A", b: "#23264F", c: "#9AA3D6" },
    photo: { width: 1600, height: 1200, credit: { name: "Armand Khoury", url: "https://unsplash.com/photos/BFlD8qNL2UI" } },
    preview: {
      kind: "id",
      rows: [
        { item: "m•••••@email.com", status: "Monitored" },
        { item: "Online store breach", status: "Action needed", alert: true },
        { item: "Mobile number", status: "No new finds" },
      ],
    },
    benefits: [
      { icon: ScanSearch, title: "Breach monitoring", text: "Checks for the details you choose in known data breaches." },
      { icon: BellRing, title: "Alerts that matter", text: "A heads-up when something turns up, not a stream of noise." },
      { icon: KeyRound, title: "Clear next steps", text: "What to change, who to contact and in what order." },
    ],
    faqs: [
      LAUNCH,
      { q: "What will it watch for?", a: "Details you choose, such as your email address or mobile number, checked against known data breaches." },
      { q: "Can it stop a breach?", a: "No service can stop a breach at another company. This is about finding out sooner and knowing what to do." },
      dataFaq("run those checks"),
      COST,
    ],
  },
};
