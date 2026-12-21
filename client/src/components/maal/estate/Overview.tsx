import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowRight, Check, ChevronDown, FileText, Flag, House, Moon, ScrollText, ShieldCheck, Sparkles, Umbrella, Users, Wallet, Scale,
} from "lucide-react";
import { WILL_TYPES, screensFor, screenDone, type WillType } from "../../../../../shared/estate-will.mjs";
import { todayIso, type SavedWill } from "./api";
import { HelpMeChoose, SuperDialog } from "./dialogs";
import { MoreText } from "../MoreText";

const PLAN_ICONS = { basic: ScrollText, full: ShieldCheck, islamic: Moon } as const;

const COMPARE: { label: string; basic: boolean | string; full: boolean | string; islamic: boolean | string }[] = [
  { label: "Will for your state or territory", basic: true, full: true, islamic: true },
  { label: "Executor, backup and guardians", basic: true, full: true, islamic: true },
  { label: "Gifts to people and charities", basic: true, full: true, islamic: "Up to ⅓" },
  { label: "Fixed Islamic shares (faraid)", basic: false, full: false, islamic: true },
  { label: "Surviving relatives recorded", basic: false, full: false, islamic: true },
  { label: "Enduring power of attorney", basic: false, full: true, islamic: true },
  { label: "Enduring guardian", basic: false, full: true, islamic: true },
  { label: "Steps to sign with two witnesses", basic: true, full: true, islamic: true },
  { label: "Kept in your Vault", basic: true, full: true, islamic: true },
];

const FAQ = [
  { q: "Is a will made online valid in Australia?", a: "It can be. It needs to be in writing and signed by you in front of two adult witnesses who are present at the same time, who then sign it too. We walk you through each step once your will is ready." },
  { q: "Does my will cover my super?", a: "Usually not. Super is held in trust by your fund, so your fund decides who receives it unless you’ve made a binding death benefit nomination. Ask your fund for its nomination form. If you nominate your estate, your will then decides who receives it." },
  { q: "What makes an Islamic will different?", a: "Most of your estate is shared using faraid, the fixed shares for your heirs. You can leave up to one third to people who don’t inherit a fixed share, or to charity. We record your surviving relatives and show each heir’s share, following the Hanafi school. Ask a qualified scholar to review it before you sign." },
  { q: "Can I change my will later?", a: "Yes. Change your answers in the builder, create your will again, then print and sign the new one in front of two witnesses. Signing a new will cancels the old one. Review it once a year, and whenever your family or assets change." },
  { q: "Does HelloMaal check my will?", a: "No. HelloMaal isn’t a law firm and doesn’t give legal advice. We turn your answers into a will and the documents that go with it. Ask a lawyer to check it suits your situation, especially if your family or assets are complex." },
];

const tick = (v: boolean | string) => (v === true ? <Check aria-label="Included" /> : v === false ? <span className="ep-dash" aria-label="Not included">—</span> : <span className="ep-third">{v}</span>);

/** Estate planning overview (Figma 432:298), built: plans start the will builder. */
export function EstateOverview({ draft }: { draft: SavedWill | null }) {
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<null | "choose" | "super">(null);
  const [faq, setFaq] = useState<number>(0);
  const start = (type: WillType) => void navigate({ to: "/app/services/estate-planning/plan", search: { type, step: "basics" } });
  const resume = () => void navigate({ to: "/app/services/estate-planning/plan", search: {} });
  const screens = draft ? screensFor(draft.data.willType) : [];
  const done = draft ? screens.filter((s) => s !== "review" && screenDone(draft.data, s, todayIso())).length : 0;

  return (
    <div className="ep-grid">
      <div className="ep-main">
        <section className="mp-card ep-card ep-hero" aria-labelledby="ep-hero-title">
          <div className="ep-row">
            <span className="ep-tile ep-tile--tint"><ScrollText aria-hidden /></span>
            <span className="ep-badge">{draft ? "In progress" : "Beta"}</span>
          </div>
          <h2 id="ep-hero-title" className="ep-h1">{draft ? `Your ${WILL_TYPES[draft.data.willType].name.toLowerCase()} is under way` : "Get your will in order"}</h2>
          {draft ? (
            <p className="ep-lead">Pick up where you left off. Your answers save as you go, and you can change any step before you create your will.</p>
          ) : (
            <MoreText className="ep-lead" lead="Write a will for your state or territory and keep it with the rest of your money.">
              <p>Choose who looks after your family, then pick a Basic will, a Full will, or an Islamic will that follows faraid, the fixed shares of Islamic inheritance.</p>
            </MoreText>
          )}
          {draft && (
            <div className="ep-progress">
              <div className="ep-bar" role="progressbar" aria-label="Will progress" aria-valuemin={0} aria-valuemax={screens.length - 1} aria-valuenow={done}>
                <span style={{ width: `${(done / (screens.length - 1)) * 100}%` }} />
              </div>
              <p className="ep-small" style={{ marginTop: 6 }}>{done} of {screens.length - 1} steps done</p>
            </div>
          )}
          <div className="ep-hero-cta">
            {draft ? (
              <button type="button" className="ep-btn ep-btn--primary ep-btn--lg" onClick={resume}>Continue your will<ArrowRight aria-hidden /></button>
            ) : (
              <a href="#ep-plans" className="ep-btn ep-btn--primary ep-btn--lg">Start your will</a>
            )}
            <span className="ep-small">{draft ? `${WILL_TYPES[draft.data.willType].name} · saved as you go` : "Takes about 20 minutes. Saved as you go."}</span>
          </div>
        </section>

        <section className="mp-card ep-card" aria-labelledby="ep-what">
          <p id="ep-what" className="ep-eyebrow ep-eyebrow--muted">What it does</p>
          <div className="ep-tiles">
            {[
              { icon: Users, t: "Your family, mapped", d: "Add your partner, children and the people you trust to carry out your wishes." },
              { icon: Scale, t: "Who inherits what", d: "Split your estate by share, or follow the fixed Islamic shares for your heirs." },
              { icon: FileText, t: "Signed and stored", d: "Steps to sign with two witnesses, then your documents kept in your Vault." },
            ].map((x) => (
              <div key={x.t} className="ep-ftile">
                <span className="ep-tile ep-tile--sm"><x.icon aria-hidden /></span>
                <h3>{x.t}</h3>
                <p className="ep-text">{x.d}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="ep-plans" className="mp-card ep-card" aria-labelledby="ep-plans-title" style={{ scrollMarginTop: 96 }}>
          <p id="ep-plans-title" className="ep-eyebrow ep-eyebrow--muted">Three ways to write your will</p>
          <div className="ep-plans">
            {(Object.keys(WILL_TYPES) as WillType[]).map((k) => {
              const p = WILL_TYPES[k];
              const Icon = PLAN_ICONS[k];
              const current = draft?.data.willType === k;
              return (
                <article key={k} className="ep-plan" data-on={current || undefined} aria-labelledby={`ep-plan-${k}`}>
                  <div className="ep-plan-top">
                    <span className="ep-tile ep-tile--tint ep-tile--sm"><Icon aria-hidden /></span>
                    {current && <span className="ep-badge">Your will</span>}
                  </div>
                  <h3 id={`ep-plan-${k}`}>{p.name}</h3>
                  <p className="ep-text">{p.blurb}</p>
                  <ul className="ep-ticks">{p.points.filter((pt) => pt !== "Wills for you and your partner").map((pt) => <li key={pt}><Check aria-hidden />{pt}</li>)}</ul>
                  {current
                    ? <button type="button" className="ep-btn ep-btn--primary" onClick={resume}>Continue</button>
                    : <button type="button" className="ep-btn ep-btn--secondary" onClick={() => start(k)}>{draft ? `Switch to ${p.name}` : `Start ${k === "islamic" ? "an" : "a"} ${p.name}`}</button>}
                </article>
              );
            })}
          </div>
        </section>

        <section className="mp-card ep-card" aria-labelledby="ep-compare">
          <p id="ep-compare" className="ep-eyebrow ep-eyebrow--muted">Compare the plans</p>
          <table className="ep-table">
            <thead><tr><th scope="col"><span className="sr-only">Feature</span></th><th scope="col">Basic</th><th scope="col">Full</th><th scope="col">Islamic</th></tr></thead>
            <tbody>
              {COMPARE.map((r) => (
                <tr key={r.label}><td>{r.label}</td><td>{tick(r.basic)}</td><td>{tick(r.full)}</td><td>{tick(r.islamic)}</td></tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="mp-card ep-card" aria-labelledby="ep-faq">
          <p id="ep-faq" className="ep-eyebrow ep-eyebrow--muted">Questions</p>
          <div className="ep-faq">
            {FAQ.map((f, i) => (
              <div key={f.q} className="ep-faq-item">
                <h3 style={{ margin: 0 }}>
                  <button type="button" className="ep-faq-q" aria-expanded={faq === i} aria-controls={`ep-faq-${i}`} onClick={() => setFaq(faq === i ? -1 : i)}>
                    {f.q}<ChevronDown aria-hidden />
                  </button>
                </h3>
                {faq === i && <p id={`ep-faq-${i}`} className="ep-faq-a">{f.a}</p>}
              </div>
            ))}
          </div>
        </section>
      </div>

      <aside className="ep-side" aria-label="Estate planning help">
        <section className="mp-card ep-card" aria-labelledby="ep-glance">
          <div className="ep-row ep-row--between">
            <h2 id="ep-glance" className="ep-h3">Your estate at a glance</h2>
            <span className="ep-badge ep-badge--quiet">Example</span>
          </div>
          <dl className="ep-glance">
            {[
              { icon: Users, k: "Family", v: "Partner and 2 children" },
              { icon: House, k: "Property", v: "1 home, owned jointly" },
              { icon: Wallet, k: "Assets", v: "4 accounts and super" },
              { icon: Flag, k: "State", v: "New South Wales" },
            ].map((x) => (
              <div key={x.k} className="ep-glance-row">
                <span className="ep-tile ep-tile--sm"><x.icon aria-hidden /></span>
                <div><dt>{x.k}</dt><dd>{x.v}</dd></div>
              </div>
            ))}
          </dl>
          <p className="ep-small" style={{ marginTop: 14 }}>Sample details. The builder fills this in from your answers and the accounts you’ve added.</p>
        </section>

        <section className="mp-card ep-card" aria-labelledby="ep-suits">
          <span className="ep-tile ep-tile--tint"><Sparkles aria-hidden /></span>
          <h2 id="ep-suits" className="ep-h3" style={{ marginTop: 12 }}>Which plan suits you?</h2>
          <p className="ep-text" style={{ marginTop: 6 }}>Answer four quick questions about your family and wishes, and we’ll point you to a plan.</p>
          <button type="button" className="ep-btn ep-btn--secondary" style={{ marginTop: 14 }} onClick={() => setDialog("choose")}>Help me choose</button>
        </section>

        <section className="mp-card ep-card ep-card--tint" aria-labelledby="ep-super">
          <h2 id="ep-super" className="ep-h3 ep-row" style={{ gap: 8 }}><Umbrella aria-hidden style={{ width: 18, height: 18 }} />Your will and your super</h2>
          <p className="ep-text" style={{ marginTop: 8 }}>Super usually isn’t covered by your will. To choose who receives it, ask your fund about a binding death benefit nomination.</p>
          <button type="button" className="ep-link" style={{ marginTop: 6, color: "inherit", textDecoration: "underline" }} onClick={() => setDialog("super")}>How it works</button>
        </section>
      </aside>

      <HelpMeChoose open={dialog === "choose"} onOpenChange={(o) => setDialog(o ? "choose" : null)} onPick={(t) => { setDialog(null); start(t); }}
        onSeeAll={() => { setDialog(null); document.getElementById("ep-plans")?.scrollIntoView({ behavior: "smooth" }); }} />
      <SuperDialog open={dialog === "super"} onOpenChange={(o) => setDialog(o ? "super" : null)} />
    </div>
  );
}
