// Per-feature config for the shared ComingSoonPage (v3, 2026-11-23).
// Copy rules: Maal's own words, Australian English, no dates, no prices, no
// provider or partner names, never claim the feature exists yet. Credit score
// copy must not suggest Maal offers credit or loans. Estate planning uses
// Australian terms only. `key` is what POST /feedback records as
// `[service-interest] <key>`.

import { Gauge, Lightbulb, ShieldCheck, type LucideIcon } from "lucide-react";

export type ComingSoonKey =
  | "credit-score";

export type Benefit = { icon: LucideIcon; title: string; text: string };
export type Faq = { q: string; a: string };
export type Preview =
  | { kind: "credit"; score: number; band: string; marker: number; change: string };

export type ComingSoonFeature = {
  key: ComingSoonKey;
  /** Page title in the header bar. */
  title: string;
  headline: string;
  text: string;
  /** Small reassurance line under the button. */
  reassurance: string;
  preview: Preview;
  benefits: [Benefit, Benefit, Benefit];
  faqs: Faq[];
};

const LAUNCH: Faq = {
  q: "When will it be ready?",
  a: "We don't have a date to share yet. Tap Notify me and we'll let you know as soon as it's ready.",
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
    headline: "Understand your credit score",
    text: "See where your score sits and what moves it.",
    reassurance: FREE,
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
};
