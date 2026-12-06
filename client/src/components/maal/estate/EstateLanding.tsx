import { useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { CircleCheck } from "lucide-react";
import { toast } from "sonner";
import { estateApi, WIZARD_PATH, type EstateState, type Tier } from "./api";
import { LegalFooter, useSetEstate } from "./shared";

// Hero photo: Joel & Jasmin Førestbird, Unsplash Licence (https://unsplash.com/photos/xzPMUMDDsfk),
// client/public/images/estate/hero.jpg + hero-900.jpg.
const photo = (w?: 900) => `/app/images/estate/hero${w ? `-${w}` : ""}.jpg`;

const TAGS: Record<Tier, string> = { basic: "Essentials", full: "Most chosen by families", trust: "Most control" };

/** HEL-160 before starting: photo hero and the three plan cards. */
export function EstateLanding({ state }: { state: EstateState }) {
  const cards = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const setEstate = useSetEstate();
  const [busy, setBusy] = useState<Tier | null>(null);
  const [photoFailed, setPhotoFailed] = useState(false);

  async function start(tier: Tier) {
    setBusy(tier);
    try {
      setEstate(await estateApi.choosePlan(tier));
      navigate({ to: WIZARD_PATH, search: { step: "choose" } });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't start your plan.");
      setBusy(null);
    }
  }

  return (
    <>
      <section className="es-hero" aria-labelledby="es-hero-title">
        {!photoFailed && (
          <img className="es-hero-photo" src={photo()} srcSet={`${photo(900)} 900w, ${photo()} 1600w`}
            sizes="(min-width: 768px) calc(100vw - 300px), 100vw" width={1600} height={1065} alt="" loading="eager"
            decoding="async" onError={() => setPhotoFailed(true)} />
        )}
        <div className="es-hero-scrim" aria-hidden />
        <div className="es-hero-inner">
          <h2 id="es-hero-title"><em>Protect</em> your family with an estate plan</h2>
          <p className="es-hero-lines">
            Answer a few questions and HelloMaal drafts your will. Our licensed will provider reviews it, then you sign it with two witnesses.
          </p>
          <button type="button" className="es-hero-btn" onClick={() => cards.current?.scrollIntoView({ behavior: "smooth", block: "start" })}>
            Find your plan
          </button>
          <div className="es-plans" ref={cards}>
            {state.tiers.map((t) => (
              <article key={t.key} className="es-plan" aria-labelledby={`es-plan-${t.key}`}>
                <p className="es-plan-tag">{TAGS[t.key]}</p>
                <h3 id={`es-plan-${t.key}`}>{t.name}</h3>
                <p className="es-plan-price">{t.price ?? "Price confirmed before you send"}</p>
                <p className="es-plan-blurb">{t.blurb}</p>
                <ul>
                  {t.points.map((p) => <li key={p}><CircleCheck aria-hidden /> <span>{p}</span></li>)}
                </ul>
                <button type="button" className="es-plan-btn" onClick={() => start(t.key)} disabled={busy !== null}>
                  {busy === t.key ? "Starting…" : "Start now"}
                </button>
              </article>
            ))}
          </div>
          <p className="es-hero-fine">
            Your answers stay in HelloMaal until you choose to send them. Nothing is shared with our will provider without your consent.
          </p>
        </div>
      </section>
      <LegalFooter credit />
    </>
  );
}
