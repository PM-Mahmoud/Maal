import { Link } from "@tanstack/react-router";
import {
  ArrowUpRight,
  Check,
  ClipboardList,
  FileQuestion,
  Files,
  Hourglass,
  ReceiptText,
} from "lucide-react";
import { Disclaimer } from "@/components/maal/Disclaimer";
import { getConstants } from "@/lib/au-constants";
import { ServiceFaq, ServiceNotify } from "../brokerage/ServiceShared";
import { daysUntilTaxDeadline, sydneyCalendarDate } from "./deadline.mjs";
import { MlsCheck } from "./MlsCheck";
import "../../nav/nav.css";
import "../services.css";
import "./tax.css";

const atoTaxReturnGuide =
  "https://www.ato.gov.au/individuals-and-families/your-tax-return/before-you-prepare-your-tax-return/preparing-your-tax-return";

const steps = [
  {
    icon: ClipboardList,
    title: "Review your Maal records",
    description: <>Use your <Link to="/app/transactions" className="underline underline-offset-2">Maal transactions</Link> to help organise your income and expenses.</>,
  },
  {
    icon: Files,
    title: "Gather your documents",
    description: <>Find receipts and statements you’ve saved in <Link to="/app/vault" className="underline underline-offset-2">Maal Vault</Link>.</>,
  },
  {
    icon: FileQuestion,
    title: "Answer the guided questions",
    description: "Follow the prompts in myTax and check the details the ATO has pre-filled.",
  },
  {
    icon: ReceiptText,
    title: "Lodge and track your return",
    description: "Submit through myTax and check your return’s progress with the ATO.",
  },
];

function taxFaqs(deadline: string) {
  const [month, day] = deadline.split(" ");
  return [
    {
      question: "When is the deadline?",
      answer: `The standard date for lodging your own return is ${day} ${month}. If that falls on a weekend, the due date is the next business day. Registered tax agents generally have later lodgement dates.`,
    },
    {
      question: "Can Maal lodge for me?",
      answer: "Maal helps you organise your records. You lodge through the ATO’s myTax service or a registered tax agent. Maal does not lodge returns or provide tax advice.",
    },
    {
      question: "What’s pre-filled?",
      answer: "The ATO can pre-fill information in myTax, such as income details from your employer. Check and complete your return before lodging. Maal doesn’t send your records to myTax.",
    },
    {
      question: "Do I need a tax agent?",
      answer: "You can lodge your own return through myTax. A registered tax agent can help you prepare your return and answer questions about your circumstances.",
    },
  ];
}

function TaxHero({ days }: { days: number }) {
  return (
    <section className="service-hero tax-hero" aria-labelledby="tax-headline">
      {/* Photo by Viktoriia Ananeva / Unsplash: https://unsplash.com/photos/dark-misty-mountain-peaks-at-dusk-lnPRVrTyj0k */}
      <img
        className="service-hero-photo"
        src="/app/images/services/tax.jpg"
        srcSet="/app/images/services/tax-900.jpg 900w, /app/images/services/tax.jpg 1800w"
        sizes="(min-width: 768px) calc(100vw - 280px), 100vw"
        width={1800}
        height={1200}
        alt=""
        loading="eager"
        fetchPriority="high"
      />
      <div className="service-hero-scrim" aria-hidden="true" />
      <div className="service-hero-inner">
        <p className="tax-countdown">
          <Hourglass size={16} aria-hidden="true" />
          {days} {days === 1 ? "day" : "days"} until the standard self-lodgement date
        </p>
        <h2 className="service-headline" id="tax-headline"><em>Lodge</em> your tax return</h2>
        <p className="service-subhead">Get your records ready and choose how to lodge.</p>
        <div className="service-glass-grid" data-columns="2">
          <article className="service-glass tax-plan">
            <div className="service-glass-head">
              <h3>Lodge it yourself</h3>
              <p>Free</p>
            </div>
            <PlanFeatures items={[
              "Use the checklist below with the records you keep in Maal",
              "Gather records of expenses for your deductions summary",
              "Lodge for free using myTax",
            ]} />
            <a
              className="service-cta"
              data-variant="light"
              href="https://my.gov.au"
              target="_blank"
              rel="noopener noreferrer"
            >
              Open myTax <ArrowUpRight size={16} aria-hidden="true" />
            </a>
          </article>
          <article className="service-glass tax-plan">
            <div className="service-glass-head">
              <h3>Expert help</h3>
              <p>From a registered tax agent</p>
            </div>
            <PlanFeatures items={[
              "Have your return reviewed by a registered tax agent",
              "Ask questions before you lodge",
            ]} />
            <ServiceNotify interestKey="tax-agent" className="tax-notify" label="Notify me about expert tax help" />
          </article>
        </div>
      </div>
    </section>
  );
}

function PlanFeatures({ items }: { items: readonly string[] }) {
  return (
    <ul className="tax-plan-features">
      {items.map((item) => (
        <li key={item}><Check size={16} aria-hidden="true" />{item}</li>
      ))}
    </ul>
  );
}

export function TaxPage() {
  const today = sydneyCalendarDate(new Date());
  const deadline = getConstants(today).keyDates.taxReturnDeadline;

  return (
    <div className="service-page">
      <header className="mn-tabs">
        <h1 className="mn-tabs-title">Tax</h1>
      </header>
      <div className="service-body">
        <TaxHero days={daysUntilTaxDeadline(today, deadline)} />
        <section className="service-panel" aria-labelledby="tax-lodgement-heading">
          <h2 className="service-panel-label service-label" id="tax-lodgement-heading">How to lodge</h2>
          <ol className="tax-steps">
            {steps.map(({ icon: Icon, title, description }, index) => (
              <li className="tax-step" key={title}>
                <span className="tax-step-icon"><Icon size={19} aria-hidden="true" /></span>
                <h3><span aria-hidden="true">{String(index + 1).padStart(2, "0")}.</span> {title}</h3>
                <p>{description}</p>
              </li>
            ))}
          </ol>
        </section>
        <section className="service-panel" aria-labelledby="tax-mls-heading">
          <h2 className="service-panel-label service-label" id="tax-mls-heading">Private health and the MLS</h2>
          <MlsCheck />
        </section>
        <ServiceFaq items={taxFaqs(deadline)} />
        <footer className="service-fine">
          <p>
            The countdown uses the standard self-lodgement date. Check the{" "}
            <a className="underline underline-offset-2" href={atoTaxReturnGuide} target="_blank" rel="noopener noreferrer">ATO’s tax return guide</a>
            {" "}for due dates and exceptions. Expert help is currently accepting expressions of interest.
          </p>
          <Disclaimer variant="inline" />
        </footer>
      </div>
    </div>
  );
}
