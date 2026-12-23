// Services → Tax and Financial planning sessions, both Coming soon (Figma
// page "29 Services · Tax & Planner sessions", 418:30, signed off 9 Dec 2026).
// One template: hero card with Notify me, what it will do, questions, and a
// side column (example or how it will work + "While you wait"). Notify me adds
// the member to a server-side waitlist. Copy avoids "advice"/"Advisor"; the
// sidebar says "Planner sessions", the page says "Financial planning sessions".
import { useEffect, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  Calculator, CalendarDays, Check, ChevronRight, CircleCheck, FileText, FolderOpen, ListChecks, MessageSquare,
  NotebookPen, Receipt, Target, type LucideIcon,
} from "lucide-react";
import { createFolder, listFiles, listFolders } from "@/components/maal/vault/api";
import { fileCount } from "../../../../../shared/vault.mjs";
import { longDate, sydneyDate } from "../../../../../shared/income-fund.mjs";
import { useWaitlist, type WaitlistKey as AnyWaitlistKey } from "./api";
import { Badge, CardHead, Faq, Rows, ServicePage, Steps, Tile, say } from "./parts";

/** The services this template covers; Credit score has its own page. */
type WaitlistKey = Exclude<AnyWaitlistKey, "credit-score">;

type Config = {
  key: WaitlistKey; title: string; short: string; icon: LucideIcon; lede: string; headline: string; text: string;
  benefits: { icon: LucideIcon; title: string; text: string }[];
  faqs: { q: string; a: string }[];
  foot: string;
};

const READY = { q: "When will it be ready?", a: "We don’t have a date to share yet. Tap Notify me and we’ll email you once it’s ready." };
const COST = { q: "What will it cost?", a: "We’ll share pricing before launch. Joining the waitlist is free and doesn’t commit you to anything." };

export const SOON: Record<WaitlistKey, Config> = {
  tax: {
    key: "tax", title: "Tax", short: "Tax", icon: Receipt,
    lede: "Tax-time automation is coming soon to HelloMaal. Here’s what it will do, and how to hear first.",
    headline: "Simplify tax time",
    text: "Keep your income, deductions and records together through the year, so you know where you stand before 30 June.",
    benefits: [
      { icon: FileText, title: "Records together", text: "Keep receipts, payslips and statements in one place through the year." },
      { icon: Calculator, title: "A clear picture", text: "See income, tax withheld and deductions build as the year goes." },
      { icon: CalendarDays, title: "Key dates", text: "Reminders around 30 June and when returns are due." },
    ],
    faqs: [
      READY,
      { q: "Will HelloMaal lodge my return?", a: "No. HelloMaal will help you keep your records together through the year. You’ll still lodge through myTax or a registered tax agent." },
      { q: "Will it tell me what to claim?", a: "No. HelloMaal isn’t a registered tax agent. It will show your records and figures so you can check them yourself or share them with a registered tax agent." },
      COST,
      { q: "How will my data be handled?", a: "Only the details you choose to keep in HelloMaal would be used, and only to show your tax picture. We’ll set out exactly how before launch." },
    ],
    foot: "The example shows how this could look, using sample figures. It is general information for educational purposes only and does not consider your objectives, financial situation or needs. Lodge your return through myTax or a registered tax agent.",
  },
  "financial-planner": {
    key: "financial-planner", title: "Financial planning sessions", short: "Financial planning sessions", icon: NotebookPen,
    lede: "1:1 sessions with a licensed financial planner are coming soon to HelloMaal. Here’s how it will work.",
    headline: "Plan the years ahead",
    text: "Pick a topic and book time with a licensed financial planner, to shape a plan around your goals.",
    benefits: [
      { icon: Target, title: "Built on your goals", text: "Start from what matters to you, with your HelloMaal numbers ready to share." },
      { icon: MessageSquare, title: "One-on-one time", text: "Talk things through with a licensed planner, just the two of you." },
      { icon: ListChecks, title: "Clear next steps", text: "Leave with steps you can track in Financial health." },
    ],
    faqs: [
      READY,
      { q: "Will HelloMaal tell me what to do?", a: "No. HelloMaal doesn’t give personal recommendations. Anything personal would come from the planner you meet, under their own licence." },
      { q: "Who are the planners?", a: "Licensed financial planners. We’ll share who they are and how they’re licensed before sessions open." },
      COST,
      { q: "What do I share with the planner?", a: "Only the HelloMaal figures you pick. Nothing would be shared unless you choose it, and you’d see exactly what goes to your planner first." },
    ],
    foot: "Financial planning sessions are not available yet. Any personal recommendations would come from the planner you meet, under their own licence, not from HelloMaal. This is general information for educational purposes only and does not consider your objectives, financial situation or needs.",
  },
};

const SESSIONS = [
  { title: "30 minutes", text: "A focused chat to work through one question or decision.", points: ["Talk through a big decision", "Weigh up your options", "Leave with clear next steps"] },
  { title: "60 minutes", text: "A fuller look at where you are and where you want to be.", points: ["Review your whole picture", "Shape a plan for your goals", "Cover several goals at once"] },
];

const HOW = [
  { title: "Pick a topic", text: "Retirement, buying a home, paying off HECS and more." },
  { title: "Choose what to share", text: "Only the HelloMaal figures you pick go to your planner." },
  { title: "Meet your planner", text: "One-on-one, for 30 or 60 minutes." },
  { title: "Track your next steps", text: "Add them to Financial health and tick them off." },
];

/** Financial year label and its 30 June for a Sydney date. */
export function taxYear(iso: string) {
  const [y, m] = iso.split("-").map(Number);
  const start = m >= 7 ? y : y - 1;
  return { label: `FY ${start}–${String(start + 1).slice(2)}`, start: `${start}-07-01`, end: `${start + 1}-06-30` };
}

export function SoonServicePage({ service }: { service: WaitlistKey }) {
  const c = SOON[service];
  const list = useWaitlist(service);
  const notify = async () => {
    try {
      await list.join();
      say(`You’re on the list. We’ll let you know when ${c.short} ${c.key === "tax" ? "is" : "are"} ready.`, <CircleCheck aria-hidden />);
    } catch (e) {
      say(e instanceof Error ? e.message : "Couldn’t add you to the list. Please try again.");
    }
  };
  const joined = list.joined === true;
  return (
    <ServicePage
      title={c.title}
      lede={c.lede}
      busy={list.joined === undefined}
      main={(
        <>
          <section className="mp-card sv-card sv-hero" aria-labelledby={`sv-${c.key}-hero`}>
            <div className="sv-hero-top"><Tile icon={c.icon} size="lg" tone="tint" /><Badge>Coming soon</Badge></div>
            <h2 id={`sv-${c.key}-hero`} className="sv-display">{c.headline}</h2>
            <p className="sv-lead">{c.text}</p>
            <div className="sv-cta">
              {joined ? (
                <button type="button" className="sv-btn sv-btn--secondary sv-btn--lg" disabled aria-disabled="true">You’re on the list</button>
              ) : (
                <button type="button" className="sv-btn sv-btn--primary sv-btn--lg" onClick={notify} disabled={list.busy || list.joined === undefined}>
                  {list.busy ? "Adding you…" : "Notify me"}
                </button>
              )}
              <span className="sv-small" aria-live="polite">
                {joined ? (list.email ? `We’ll email ${list.email} once it’s ready.` : "We’ll email you once it’s ready.") : "Free to join the waitlist."}
              </span>
            </div>
          </section>

          {c.key === "financial-planner" && (
            <section className="mp-card sv-card" aria-labelledby="sv-sessions">
              <p id="sv-sessions" className="sv-eyebrow">Session options</p>
              <div className="sv-two">
                {SESSIONS.map((s) => (
                  <article key={s.title} className="sv-option" aria-label={s.title}>
                    <h3 className="sv-h3l">{s.title}</h3>
                    <p className="sv-text">{s.text}</p>
                    <ul className="sv-ticks">{s.points.map((p) => <li key={p}><Check aria-hidden />{p}</li>)}</ul>
                    <p className="sv-small">Pricing shared before launch</p>
                  </article>
                ))}
              </div>
            </section>
          )}

          <section className="mp-card sv-card" aria-labelledby={`sv-${c.key}-what`}>
            <p id={`sv-${c.key}-what`} className="sv-eyebrow">What it will do</p>
            <div className="sv-three">
              {c.benefits.map((b) => (
                <div key={b.title} className="sv-ftile">
                  <Tile icon={b.icon} size="sm" tone="card" />
                  <h3 className="sv-h3">{b.title}</h3>
                  <p className="sv-text">{b.text}</p>
                </div>
              ))}
            </div>
          </section>

          <Faq id={`sv-${c.key}-faq`} items={c.faqs} />
        </>
      )}
      side={c.key === "tax" ? <TaxSide /> : <PlannerSide />}
      foot={<p className="sv-fine">{c.foot}</p>}
    />
  );
}

function TaxSide() {
  const today = sydneyDate();
  const fy = taxYear(today);
  return (
    <>
      <section className="mp-card sv-card" aria-labelledby="sv-tax-example">
        <CardHead id="sv-tax-example" title={`${fy.label} so far`} trailing={<Badge quiet>Example</Badge>} />
        <p className="sv-small sv-mt8">1 July to {longDate(today)}</p>
        <Rows rows={[
          { k: "Salary and wages", v: "$38,500" },
          { k: "Tax withheld", v: "$8,904" },
          { k: "Work-related deductions", v: "$640" },
          { k: "Receipts saved", v: "9" },
        ]} />
        <div className="sv-note">
          <CalendarDays aria-hidden />
          <div><p className="sv-note-t">{longDate(fy.end)}</p><p className="sv-small">End of the financial year</p></div>
        </div>
        <p className="sv-small sv-mt12">Sample figures. Indicative and educational only.</p>
      </section>
      <TaxFolderCard />
    </>
  );
}

/** "While you wait": opens the member's Vault folder named Tax, or makes one. */
function TaxFolderCard() {
  const navigate = useNavigate();
  const [folder, setFolder] = useState<{ id: string; count: number } | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    Promise.all([listFolders(), listFiles()])
      .then(([fl, files]) => {
        const f = fl.folders.find((x) => x.name.trim().toLowerCase() === "tax");
        if (live) setFolder(f ? { id: String(f.id), count: files.filter((x) => String(x.folder_id) === String(f.id)).length } : null);
      })
      .catch(() => { if (live) setFolder(null); });
    return () => { live = false; };
  }, []);
  const make = async () => {
    setBusy(true);
    try {
      const f = await createFolder("Tax");
      void navigate({ to: "/app/vault", search: { folder: String(f.id) } });
    } catch (e) {
      say(e instanceof Error ? e.message : "We couldn’t create that folder.");
      setBusy(false);
    }
  };
  return (
    <section className="mp-card sv-card" aria-labelledby="sv-tax-folder">
      <CardHead icon={FolderOpen} id="sv-tax-folder" title="Start your tax folder now" />
      <p className="sv-text sv-mt12">
        {folder ? "Your Vault already has a Tax folder. Save receipts and statements there as they come in."
          : "Make a Tax folder in your Vault and save receipts and statements there as they come in."}
      </p>
      {folder === undefined ? null : folder ? (
        <Link to="/app/vault" search={{ folder: folder.id }} className="sv-link sv-mt8">Open Tax folder · {fileCount(folder.count)}<ChevronRight aria-hidden /></Link>
      ) : (
        <button type="button" className="sv-link sv-mt8" onClick={make} disabled={busy}>{busy ? "Creating…" : "Create a Tax folder"}<ChevronRight aria-hidden /></button>
      )}
    </section>
  );
}

function PlannerSide() {
  return (
    <>
      <section className="mp-card sv-card" aria-labelledby="sv-how">
        <h2 id="sv-how" className="sv-h3">How it will work</h2>
        <Steps items={HOW} large />
      </section>
      <section className="mp-card sv-card" aria-labelledby="sv-goals">
        <CardHead icon={Target} id="sv-goals" title="Get your goals ready" />
        <p className="sv-text sv-mt12">Sessions start from your goals. Keep them up to date so you’re ready to talk them through.</p>
        <Link to="/app/goals" className="sv-link sv-mt8">Review your goals<ChevronRight aria-hidden /></Link>
      </section>
    </>
  );
}
