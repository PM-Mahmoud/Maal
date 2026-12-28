import { useEffect, useState } from "react";
import { Check, Moon, ScrollText, ShieldCheck, Sparkles, Umbrella } from "lucide-react";
import { AU_STATES, recommendPlan, WILL_TYPES, type WillType } from "../../../../../shared/estate-will.mjs";
import { EpDialog, SelectField } from "./parts";

type Answers = { minors: string; faraid: string; powers: string; state: string };
const QUESTIONS: { key: keyof Answers; short: string; title: string; text: string; options?: { value: string; label: string; sub: string }[] }[] = [
  { key: "minors", short: "Do you have children under 18?", title: "Do you have children under 18?", text: "If you do, your will can name a guardian to look after them.",
    options: [{ value: "yes", label: "Yes", sub: "We’ll ask who you’d like as their guardian." }, { value: "no", label: "No", sub: "You can add children later if that changes." }] },
  { key: "faraid", short: "Should your will follow faraid?", title: "Would you like your will to follow Islamic inheritance rules?", text: "An Islamic will shares your estate using faraid, the fixed shares set out in the Quran.",
    options: [
      { value: "yes", label: "Yes, follow faraid", sub: "We’ll ask who your surviving relatives are." },
      { value: "no", label: "No", sub: "You choose who inherits and how much." },
      { value: "unsure", label: "I’m not sure yet", sub: "You can change this before you finish." },
    ] },
  { key: "powers", short: "Do you want someone to decide for you if you can’t?", title: "Do you want someone to decide for you if you can’t?", text: "An enduring power of attorney and an enduring guardian make money and health decisions for you if you lose capacity.",
    options: [{ value: "yes", label: "Yes", sub: "We’ll ask who you’d like to choose." }, { value: "no", label: "Not now", sub: "You can add this later." }, { value: "unsure", label: "I’m not sure", sub: "We’ll explain it as you go." }] },
  { key: "state", short: "Which state or territory do you live in?", title: "Which state or territory do you live in?", text: "Wills laws differ by state and territory, so we’ll use the rules where you live." },
];
const ICONS = { basic: ScrollText, full: ShieldCheck, islamic: Moon } as const;

/** Help me choose (Figma 433:1101 + result 433:1415). */
export function HelpMeChoose({ open, onOpenChange, onPick, onSeeAll }: {
  open: boolean; onOpenChange: (o: boolean) => void; onPick: (t: WillType) => void; onSeeAll: () => void;
}) {
  const [i, setI] = useState(0);
  const [a, setA] = useState<Answers>({ minors: "", faraid: "", powers: "", state: "" });
  useEffect(() => { if (open) { setI(0); setA({ minors: "", faraid: "", powers: "", state: "" }); } }, [open]);
  const q = QUESTIONS[i];
  const done = i >= QUESTIONS.length;
  const rec = recommendPlan({ minors: a.minors, faraid: a.faraid, powers: a.powers === "unsure" ? "yes" : a.powers });
  const Icon = ICONS[rec.plan];
  if (done) {
    return (
      <EpDialog open={open} onOpenChange={onOpenChange} icon={Sparkles} title="Help me choose"
        footer={<><button type="button" className="ep-btn ep-btn--secondary" onClick={onSeeAll}>See all plans</button>
          <button type="button" className="ep-btn ep-btn--primary" onClick={() => onPick(rec.plan)}>Start the {WILL_TYPES[rec.plan].name}</button></>}>
        <div className="ep-result">
          <span className="ep-tile ep-tile--card"><Icon aria-hidden /></span>
          <div><h3>The {WILL_TYPES[rec.plan].name} looks like a good fit</h3><p>Based on your answers{a.state ? ` · ${AU_STATES[a.state]}` : ""}.</p></div>
        </div>
        <div>
          <p className="ep-eyebrow ep-eyebrow--muted">Why this plan</p>
          <ul className="ep-ticks ep-ticks--lg" style={{ marginTop: 10 }}>{rec.why.map((w) => <li key={w}><Check aria-hidden />{w}</li>)}</ul>
        </div>
        <p className="ep-small">This is a starting point based on four answers, not a review of your situation. A lawyer can confirm what suits you, and a qualified scholar can review an Islamic will.</p>
      </EpDialog>
    );
  }
  const answered = !!a[q.key];
  return (
    <EpDialog open={open} onOpenChange={onOpenChange} icon={Sparkles} title="Help me choose"
      footer={<>{i > 0 ? <button type="button" className="ep-btn ep-btn--ghost" onClick={() => setI(i - 1)}>Back</button> : <span />}
        <button type="button" className="ep-btn ep-btn--primary" disabled={!answered} onClick={() => setI(i + 1)}>{i === QUESTIONS.length - 1 ? "See my plan" : "Next"}</button></>}>
      <div>
        <p className="ep-small">Question {i + 1} of 4</p>
        <div className="ep-qbar" aria-hidden>{QUESTIONS.map((x, j) => <span key={x.key} data-on={j <= i || undefined} />)}</div>
      </div>
      <h3 className="ep-qtitle">{q.title}</h3>
      <p className="ep-text">{q.text}</p>
      {q.options ? (
        <div className="ep-stack" role="radiogroup" aria-label={q.title}>
          {q.options.map((o) => (
            <button key={o.value} type="button" role="radio" aria-checked={a[q.key] === o.value} className="ep-radio ep-radio--tall"
              onClick={() => setA({ ...a, [q.key]: o.value })}>
              <span className="ep-dot" aria-hidden />
              <span className="ep-radio-text"><span>{o.label}</span><small>{o.sub}</small></span>
            </button>
          ))}
        </div>
      ) : (
        <SelectField label="State or territory" value={a.state} onChange={(v) => setA({ ...a, state: v })}
          options={Object.entries(AU_STATES).map(([value, label]) => ({ value, label }))} />
      )}
      <ol className="ep-qlist" aria-label="The four questions">
        <li style={{ fontSize: 11, fontWeight: 600, letterSpacing: ".06em", textTransform: "uppercase" }}>The four questions</li>
        {QUESTIONS.map((x, j) => <li key={x.key} data-on={j === i || undefined}>{j + 1}.&nbsp; {x.short}</li>)}
      </ol>
    </EpDialog>
  );
}

/** Your will and your super (Figma 433:1970). */
export function SuperDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <EpDialog open={open} onOpenChange={onOpenChange} icon={Umbrella} title="Your will and your super"
      footer={<button type="button" className="ep-btn ep-btn--primary" onClick={() => onOpenChange(false)}>Got it</button>}>
      <p className="ep-text" style={{ fontSize: 15, lineHeight: "22px" }}>Super is held in trust by your fund, so it usually isn’t part of your estate and your will doesn’t decide who gets it.</p>
      <ul className="ep-ticks ep-ticks--lg" style={{ margin: 0, padding: 16, borderRadius: 12, background: "var(--mh-chip)" }}>
        <li><Check aria-hidden />A binding death benefit nomination tells your fund who to pay. Some lapse after three years unless renewed.</li>
        <li><Check aria-hidden />You can usually nominate your spouse, children, someone financially dependent on you, or your estate.</li>
        <li><Check aria-hidden />If you nominate your estate, your will then decides who receives it.</li>
        <li><Check aria-hidden />Life insurance held in your super follows the same rules.</li>
      </ul>
      <p className="ep-small">Ask your fund for its nomination form. Rules differ between funds.</p>
    </EpDialog>
  );
}
