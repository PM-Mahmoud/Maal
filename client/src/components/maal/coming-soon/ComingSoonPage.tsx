import { toast } from "sonner";
import { ChevronDown } from "lucide-react";
import { COMING_SOON, type ComingSoonFeature, type ComingSoonKey, type Preview } from "./features";
import { useWaitlist } from "@/components/maal/services/api";
import { Example, ExampleFigure, Intro } from "@/components/maal/app/Intro";
import "./coming-soon.css";

/**
 * One "Coming soon" page for every feature that isn't live yet: the shared
 * Intro with a "Notify me" button that registers interest, then questions and
 * the fine print.
 */
export function ComingSoonPage({ feature }: { feature: ComingSoonKey }) {
  const f = COMING_SOON[feature];
  const interest = useInterest(f);
  return (
    <div className="mh cs">
      <div className="mh-page">
        <h1 className="sr-only">{f.title}</h1>
        <Intro id={`cs-${f.key}`} badge="Coming soon" title={f.headline} text={f.text} note={f.reassurance}
          actions={<SoonButton interest={interest} />} example={<PreviewCard preview={f.preview} />} benefits={f.benefits} />
        <section className="cs-faqs" aria-labelledby={`cs-${f.key}-faq`}>
          <h2 id={`cs-${f.key}-faq`} className="mh-title">Questions</h2>
          {f.faqs.map((faq) => (
            <details key={faq.q}>
              <summary><h3>{faq.q}</h3><ChevronDown aria-hidden strokeWidth={1.75} /></summary>
              <p>{faq.a}</p>
            </details>
          ))}
        </section>
        <p className="cs-fine">
          Coming soon features aren’t available yet. Details, providers and pricing may change before launch.
          HelloMaal does not provide financial advice.
        </p>
      </div>
    </div>
  );
}

type Interest = { state: "loading" | "idle" | "sending" | "done"; notify: () => void };

/** The waitlist is kept on the server per member, so it follows them between
 * browsers and never shows someone else's answer. */
function useInterest(f: ComingSoonFeature): Interest {
  const list = useWaitlist(f.key);
  const state = list.joined === undefined ? "loading" : list.joined ? "done" : list.busy ? "sending" : "idle";
  const notify = async () => {
    if (state !== "idle") return;
    try {
      await list.join();
      toast.success(`Thanks. We'll let you know when ${f.title} is ready.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save that. Please try again.");
    }
  };
  return { state, notify };
}

function SoonButton({ interest: { state, notify } }: { interest: Interest }) {
  return (
    <button type="button" className="it-btn" onClick={notify} disabled={state !== "idle"}>
      {state === "done" ? "You’re on the list" : state === "sending" ? "Adding you…" : "Notify me"}
    </button>
  );
}

function PreviewCard({ preview: p }: { preview: Preview }) {
  switch (p.kind) {
    case "credit":
      return (
        <Example title="Credit score">
          <ExampleFigure value={String(p.score)} note={p.band} />
          <div className="cs-segs" aria-hidden>
            {[0, 1, 2, 3, 4].map((i) => <span key={i} data-on={i === p.marker || undefined} />)}
          </div>
          <p className="cs-change">{p.change}</p>
        </Example>
      );
  }
}
