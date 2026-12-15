import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { toast } from "sonner";
import { ArrowUpRight, Check, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, X } from "lucide-react";
import { COMING_SOON, type ComingSoonFeature, type ComingSoonKey, type Faq, type Preview } from "./features";
import { hasNotified, registerServiceInterest, rememberNotified } from "./interest";
import "../nav/nav.css";
import "./coming-soon.css";

/**
 * One "Coming soon" page for every feature that isn't live yet (v3, 2026-11-23):
 * a tall textured hero (optional photo at /app/images/coming-soon/<key>.jpg over
 * a CSS texture fallback) with a Lora headline, a white "Coming soon" button
 * that registers interest, and a frosted example card; then Benefits, an
 * optional comparison table, an FAQ row and fine print.
 */
export function ComingSoonPage({ feature }: { feature: ComingSoonKey }) {
  const f = COMING_SOON[feature];
  const interest = useInterest(f);
  return (
    <div className="cs-root">
      <header className="mn-tabs cs-head">
        <h1 className="mn-tabs-title cs-title">{f.title}</h1>
      </header>
      <div className="cs-body">
        <Hero f={f} interest={interest} />
        <Benefits f={f} />
        <FaqRow id={`cs-${f.key}-faq`} faqs={f.faqs} />
        <p className="cs-fine">
          Coming soon features aren't available yet. Details, providers and pricing may change before launch.
          HelloMaal does not provide financial advice.
          {f.photo && (
            <>
              {" "}
              <span className="cs-credit">
                Photo:{" "}
                <a href={f.photo.credit.url} target="_blank" rel="noopener noreferrer">{f.photo.credit.name} / Unsplash</a>
              </span>
            </>
          )}
        </p>
      </div>
    </div>
  );
}

type Interest = { state: "idle" | "sending" | "done"; notify: () => void };

function useInterest(f: ComingSoonFeature): Interest {
  const [state, setState] = useState<Interest["state"]>("idle");
  // Read after mount so the first render and storage-less browsers agree.
  useEffect(() => { setState(hasNotified(f.key) ? "done" : "idle"); }, [f.key]);
  const notify = useCallback(async () => {
    if (state !== "idle") return;
    setState("sending");
    try {
      await registerServiceInterest(f.key);
      rememberNotified(f.key);
      setState("done");
      toast.success(`Thanks. We'll let you know when ${f.title} is ready.`);
    } catch (e) {
      setState("idle");
      toast.error(e instanceof Error ? e.message : "Couldn't save that. Please try again.");
    }
  }, [f.key, f.title, state]);
  return { state, notify };
}

function SoonButton({ interest, className = "" }: { interest: Interest; className?: string }) {
  const { state, notify } = interest;
  return (
    <button type="button" className={`cs-btn ${className}`} onClick={notify} disabled={state !== "idle"}>
      {state === "done" ? "We'll let you know" : state === "sending" ? "Saving…" : "Coming soon"}
    </button>
  );
}

/** Hero photos ship from client/public (served under /app). */
const photoUrl = (key: string, w?: 900) => `/app/images/coming-soon/${key}${w ? `-${w}` : ""}.jpg`;

function Hero({ f, interest }: { f: ComingSoonFeature; interest: Interest }) {
  // The CSS texture sits underneath and shows on its own if the photo fails.
  const [photoFailed, setPhotoFailed] = useState(!f.photo);
  useEffect(() => setPhotoFailed(!f.photo), [f.key, f.photo]);
  const style = { "--m-base": f.mood.base, "--m-a": f.mood.a, "--m-b": f.mood.b, "--m-c": f.mood.c } as CSSProperties;
  return (
    <section className="cs-hero" data-photo={photoFailed ? undefined : "true"} style={style} aria-labelledby={`cs-${f.key}-headline`}>
      <div className="cs-hero-bg" aria-hidden />
      {!photoFailed && f.photo && (
        <img
          key={f.key}
          className="cs-hero-photo"
          src={photoUrl(f.key)}
          srcSet={`${photoUrl(f.key, 900)} 900w, ${photoUrl(f.key)} 1600w`}
          sizes="(min-width: 768px) calc(100vw - 300px), 100vw"
          width={f.photo.width}
          height={f.photo.height}
          alt=""
          loading="eager"
          fetchPriority="high"
          decoding="async"
          style={f.photo.position ? { objectPosition: f.photo.position } : undefined}
          onError={() => setPhotoFailed(true)}
        />
      )}
      <div className="cs-hero-scrim" aria-hidden />
      <div className="cs-hero-inner">
        <h2 id={`cs-${f.key}-headline`} className="cs-headline">
          <em>{f.headline.italic}</em> {f.headline.rest}
        </h2>
        <p className="cs-lines"><span>{f.lines[0]}</span> <span>{f.lines[1]}</span></p>
        <SoonButton interest={interest} />
        <p className="cs-reassure">{f.reassurance}</p>
        <PreviewCards preview={f.preview} />
      </div>
    </section>
  );
}

function GlassHead({ label }: { label: string }) {
  return (
    <div className="cs-glass-head">
      <span className="cs-label cs-glass-label">{label}</span>
      <span className="cs-example">Example</span>
    </div>
  );
}

function PreviewCards({ preview: p }: { preview: Preview }) {
  switch (p.kind) {
    case "credit":
      return (
        <div className="cs-glass cs-glass-sm">
          <GlassHead label="Credit score" />
          <div className="cs-glass-body">
            <div className="cs-score-row"><span className="cs-score">{p.score}</span><span className="cs-muted-w">{p.band}</span></div>
            <div className="cs-segs" aria-hidden>
              {[0, 1, 2, 3, 4].map((i) => (
                <span key={i} className="cs-seg" data-on={i === p.marker ? "true" : undefined}>
                  {i === p.marker && <small>You</small>}
                </span>
              ))}
            </div>
            <p className="cs-change"><strong>{p.change.split(" ")[0]}</strong> {p.change.split(" ").slice(1).join(" ")}</p>
          </div>
        </div>
      );
  }
}

function Benefits({ f }: { f: ComingSoonFeature }) {
  return (
    <section className="cs-panel" aria-labelledby={`cs-${f.key}-benefits`}>
      <h2 id={`cs-${f.key}-benefits`} className="cs-label cs-panel-label">Benefits</h2>
      <ul className="cs-benefits">
        {f.benefits.map(({ icon: Icon, title, text }) => (
          <li key={title} className="cs-benefit">
            <span className="cs-benefit-icon"><Icon aria-hidden strokeWidth={1.6} /></span>
            <div>
              <h3 className="cs-benefit-title">{title}</h3>
              <p className="cs-benefit-text">{text}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function FaqRow({ id, faqs }: { id: string; faqs: Faq[] }) {
  const rowRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [edges, setEdges] = useState({ start: true, end: true });

  useEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    const update = () => setEdges({
      start: el.scrollLeft <= 1,
      end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 1,
    });
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    ro?.observe(el);
    return () => { el.removeEventListener("scroll", update); ro?.disconnect(); };
  }, []);

  const step = (dir: 1 | -1) => {
    const el = rowRef.current;
    if (el) el.scrollBy({ left: dir * Math.max(240, el.clientWidth * 0.8), behavior: "smooth" });
  };

  return (
    <section className="cs-panel" aria-labelledby={id}>
      <h2 id={id} className="cs-label cs-panel-label">FAQ</h2>
      <ul ref={rowRef} className="cs-faqs">
        {faqs.map((faq, i) => {
          const isOpen = open === i;
          const answerId = `${id}-a${i}`;
          return (
            <li key={faq.q} className="cs-faq">
              <h3 className="cs-faq-q">{faq.q}</h3>
              <p id={answerId} className="cs-faq-a" hidden={!isOpen}>{faq.a}</p>
              <button type="button" className="cs-more" aria-expanded={isOpen} aria-controls={answerId}
                onClick={() => setOpen(isOpen ? null : i)}>
                {isOpen ? "Show less" : "Read more"} <ArrowUpRight aria-hidden strokeWidth={1.6} />
              </button>
            </li>
          );
        })}
      </ul>
      <div className="cs-arrows">
        <button type="button" className="cs-arrow" onClick={() => step(-1)} disabled={edges.start} aria-label="Previous questions">
          <ChevronLeft aria-hidden strokeWidth={1.6} />
        </button>
        <button type="button" className="cs-arrow" onClick={() => step(1)} disabled={edges.end} aria-label="More questions">
          <ChevronRight aria-hidden strokeWidth={1.6} />
        </button>
      </div>
    </section>
  );
}
