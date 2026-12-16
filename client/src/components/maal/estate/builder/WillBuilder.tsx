import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { CircleCheck } from "lucide-react";
import {
  emptyWill, ISLAMIC_PARTS, screensFor, screenDone, STEPS, WILL_TYPES, type Screen, type Will, type WillType,
} from "../../../../../../shared/estate-will.mjs";
import { PageHeader } from "@/components/maal/page/PageHeader";
import { getWill, saveWill, todayIso, type SavedWill } from "../api";
import { EstateFoot } from "../EstatePage";
import { SCREENS } from "./steps";
import "../estate.css";

export const BUILDER_SCREENS: Screen[] = ["basics", "executors", "assets", "inherits", "relatives", "shares", "bequest", "instructions", "review"];

const LEDES: Record<Screen, string> = {
  basics: "Tell us about you and your family.",
  executors: "Choose the people who carry out your wishes.",
  assets: "List what you own, so your executor knows where to look.",
  inherits: "Choose who receives your estate, and in what shares.",
  relatives: "Record your surviving relatives, so we can show the fixed share for each heir.",
  shares: "Check the fixed share for each heir, based on the relatives you recorded.",
  bequest: "Leave up to one third to people who don’t inherit a fixed share, or to charity.",
  instructions: "Add your funeral wishes and anything else your executor should know. This step is optional.",
  review: "Check everything, then create your will.",
};

export const stepOf = (s: Screen) => STEPS.find((x) => x.key === s || x.parts?.includes(s)) || STEPS[0];

export type StepProps = {
  will: Will;
  update: (fn: (w: Will) => Will) => void;
  go: (s: Screen) => void;
  next: () => void;
  back: () => void;
  today: string;
  saved: SavedWill | null;
  flush: () => Promise<void>;
};

/** Will builder: one screen per step, side stepper, autosave (Figma 434:1590 onwards). */
export function WillBuilder({ step, type }: { step?: Screen; type?: WillType }) {
  const navigate = useNavigate();
  const [saved, setSaved] = useState<SavedWill | null>(null);
  const [will, setWill] = useState<Will | null>(null);
  const [saving, setSaving] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const timer = useRef<number | null>(null);
  const pending = useRef<Will | null>(null);
  const today = useMemo(() => todayIso(), []);

  useEffect(() => {
    let live = true;
    getWill().then(({ will: s }) => {
      if (!live) return;
      if (!s && !type) { void navigate({ to: "/app/services/estate-planning", replace: true }); return; }
      setSaved(s);
      let w = s ? s.data : emptyWill(type);
      if (type && w.willType !== type) {
        w = { ...w, willType: type, acknowledged: false };
        pending.current = w;
        void saveWill(w).then((r) => setSaved(r.will)).catch(() => setSaving("error"));
      }
      setWill(w);
    }).catch(() => { if (live) setSaving("error"); });
    return () => { live = false; };
  }, [navigate, type]);

  const flush = useCallback(async () => {
    if (timer.current) { window.clearTimeout(timer.current); timer.current = null; }
    const w = pending.current;
    if (!w) return;
    pending.current = null;
    setSaving("saving");
    try { const r = await saveWill(w); setSaved(r.will); setSaving("saved"); } catch { setSaving("error"); }
  }, []);

  useEffect(() => () => { void flush(); }, [flush]);

  const update = useCallback((fn: (w: Will) => Will) => {
    setWill((cur) => {
      if (!cur) return cur;
      const next = fn(cur);
      pending.current = next;
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => { void flush(); }, 700);
      return next;
    });
  }, [flush]);

  if (!will) {
    return (
      <div className="mp ep">
        <PageHeader title="Estate planning" />
        <div className="mp-body ep-body"><div className="mp-card ep-skel" role="status" aria-busy="true" aria-label="Loading your will" /></div>
      </div>
    );
  }

  const screens = screensFor(will.willType);
  const current: Screen = step && screens.includes(step) ? step : screens.find((s) => s !== "review" && !screenDone(will, s, today)) || "review";
  const idx = screens.indexOf(current);
  const go = (s: Screen) => {
    void flush();
    void navigate({ to: "/app/services/estate-planning/plan", search: { step: s } });
    window.scrollTo({ top: 0 });
  };
  const next = () => go(screens[Math.min(idx + 1, screens.length - 1)]);
  const back = () => (idx === 0 ? (void flush(), void navigate({ to: "/app/services/estate-planning" })) : go(screens[idx - 1]));
  const st = stepOf(current);
  const Step = SCREENS[current];
  const props: StepProps = { will, update, go, next, back, today, saved, flush };

  return (
    <div className="mp ep">
      <PageHeader title="Estate planning" />
      <div className="mp-body ep-body">
        <h1 className="ep-page-title">Estate planning</h1>
        <p className="mp-lede">Step {st.n} of {STEPS.length}. {LEDES[current]}</p>
        <div className="ep-mobile-steps" aria-label="Your progress">
          <div className="ep-row ep-row--between">
            <span className="ep-small"><strong style={{ color: "var(--mh-ink)" }}>{st.label}</strong> · Step {st.n} of {STEPS.length}</span>
            <span className="ep-badge">{WILL_TYPES[will.willType].badge}</span>
          </div>
          <div className="ep-qbar" style={{ gridTemplateColumns: `repeat(${STEPS.length}, 1fr)` }} aria-hidden>
            {STEPS.map((s) => <span key={s.key} data-on={s.n <= st.n || undefined} />)}
          </div>
        </div>
        <div className="ep-grid">
          <div className="ep-main">
            <Step {...props} />
          </div>
          <aside className="ep-side" aria-label="Your will">
            <Stepper will={will} current={current} today={today} go={go} saving={saving} />
            {Step.Side && <Step.Side {...props} />}
          </aside>
        </div>
        <EstateFoot />
      </div>
    </div>
  );
}

function Stepper({ will, current, today, go, saving }: { will: Will; current: Screen; today: string; go: (s: Screen) => void; saving: string }) {
  const islamic = will.willType === "islamic";
  const curStep = stepOf(current);
  return (
    <section className="mp-card ep-card ep-stepper" aria-labelledby="ep-yourwill">
      <div className="ep-row ep-row--between">
        <h2 id="ep-yourwill" className="ep-h3">Your will</h2>
        <span className="ep-badge">{WILL_TYPES[will.willType].badge}</span>
      </div>
      <ol className="ep-steps">
        {STEPS.map((s) => {
          const target: Screen = s.key === "inherits" && islamic ? "relatives" : (s.key as Screen);
          const parts = islamic && s.parts ? (s.parts as Screen[]) : null;
          const done = parts ? parts.every((p) => p === "bequest" ? !!will.islamic.recordedAt : screenDone(will, p, today)) : s.key !== "review" && screenDone(will, target, today);
          const on = curStep.key === s.key;
          return (
            <li key={s.key}>
              <button type="button" className="ep-step" aria-current={on ? "step" : undefined} data-done={done || undefined} onClick={() => go(target)}>
                {done && !on ? <CircleCheck aria-label="Done" /> : <span className="ep-step-n">{s.n}</span>}
                {s.label}
              </button>
              {parts && on && (
                <ul className="ep-subs">
                  {ISLAMIC_PARTS.map((p) => {
                    const pd = p.key !== current && (p.key === "bequest" ? false : screenDone(will, p.key, today));
                    return (
                      <li key={p.key}>
                        <button type="button" className="ep-sub" aria-current={p.key === current ? "step" : undefined} data-done={pd || undefined} onClick={() => go(p.key)}>
                          {pd && <CircleCheck aria-hidden />}{p.label}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
      <p className="ep-small" style={{ marginTop: 12 }} role="status">
        {saving === "saving" ? "Saving…" : saving === "error" ? "Couldn’t save. Check your connection." : "Saved as you go. You can come back to any step."}
      </p>
    </section>
  );
}
