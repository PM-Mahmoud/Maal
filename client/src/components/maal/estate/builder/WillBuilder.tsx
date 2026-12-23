import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import { CircleCheck, TriangleAlert } from "lucide-react";
import {
  emptyWill, ISLAMIC_PARTS, screensFor, screenDone, STEPS, WILL_TYPES, withCounted, type Screen, type Will, type WillType,
} from "../../../../../../shared/estate-will.mjs";
import { PageHeader } from "@/components/maal/page/PageHeader";
import { getWill, saveWill, todayIso, type SavedWill } from "../api";
import { EstateFoot } from "../EstatePage";
import { EpDialog, Note } from "../parts";
import { SCREENS } from "./steps";
import "../estate.css";

import { BUILDER_SCREENS } from "../search";

export { BUILDER_SCREENS };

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
  /** Save what isn’t saved yet. False if it couldn’t be saved. */
  flush: () => Promise<boolean>;
};

/** Will builder: one screen per step, side stepper, autosave (Figma 434:1590 onwards). */
export function WillBuilder({ step, type }: { step?: Screen; type?: WillType }) {
  const navigate = useNavigate();
  const [saved, setSaved] = useState<SavedWill | null>(null);
  const [will, setWill] = useState<Will | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const timer = useRef<number | null>(null);
  const pending = useRef<Will | null>(null);
  const running = useRef<Promise<boolean> | null>(null);
  const loaded = useRef(false);
  // Where to open: the first unfinished step when the will loaded, not whichever is unfinished right now.
  const start = useRef<Screen>("basics");
  const today = useMemo(() => todayIso(), []);

  // One save at a time, newest answers last. Answers that didn’t save stay pending.
  const flush = useCallback((): Promise<boolean> => {
    if (timer.current) { window.clearTimeout(timer.current); timer.current = null; }
    if (running.current) return running.current.then(() => (pending.current ? flush() : true));
    const w = pending.current;
    if (!w) return Promise.resolve(true);
    setSaving("saving");
    running.current = saveWill(w).then((r) => {
      if (pending.current === w) pending.current = null;
      setSaved(r.will); setSaving("saved");
      return true;
    }).catch(() => { setSaving("error"); return false; }).finally(() => { running.current = null; });
    return running.current;
  }, []);

  useEffect(() => {
    // The type leaves the address on the first step change; loading again would undo unsaved answers.
    if (loaded.current) return;
    let live = true;
    setFailed(false);
    getWill().then(({ will: s }) => {
      if (!live) return;
      if (!s && !type) { void navigate({ to: "/app/services/estate-planning", replace: true }); return; }
      setSaved(s);
      let w = s ? withCounted(s.data) : emptyWill(type);
      if (type && w.willType !== type) {
        w = { ...w, willType: type, acknowledged: false };
        pending.current = w;
        void flush();
      }
      loaded.current = true;
      start.current = screensFor(w.willType).find((x) => x !== "review" && !screenDone(w, x, today)) || "review";
      setWill(w);
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [navigate, type, attempt, flush, today]);

  useEffect(() => () => { void flush(); }, [flush]);

  // Leaving the builder saves first, and asks when that fails.
  const leaving = useBlocker({
    shouldBlockFn: async ({ current: from, next: to }) => from.pathname !== to.pathname && !!pending.current && !(await flush()),
    enableBeforeUnload: () => !!pending.current,
    withResolver: true,
  });

  // Answers that couldn’t be saved: try again when back online.
  useEffect(() => {
    if (saving !== "error") return;
    const retry = () => { void flush(); };
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [saving, flush]);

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
        <div className="mp-body ep-body">{failed ? (
          <section className="mp-card ep-card" role="alert">
            <h1 className="ep-h2">We couldn’t open your will</h1>
            <p className="ep-lead">Your answers are safe. Check your connection, then try again.</p>
            <button type="button" className="ep-btn ep-btn--primary" style={{ marginTop: 20 }} onClick={() => setAttempt((n) => n + 1)}>Try again</button>
          </section>
        ) : <div className="mp-card ep-skel" role="status" aria-busy="true" aria-label="Loading your will" />}</div>
      </div>
    );
  }

  const screens = screensFor(will.willType);
  const current: Screen = step && screens.includes(step) ? step : start.current;
  const idx = screens.indexOf(current);
  const go = (s: Screen) => {
    void flush();
    void navigate({ to: "/app/services/estate-planning/plan", search: { step: s } });
    window.scrollTo({ top: 0 });
  };
  const next = () => go(screens[Math.min(idx + 1, screens.length - 1)]);
  const back = () => (idx === 0 ? void navigate({ to: "/app/services/estate-planning" }) : go(screens[idx - 1]));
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
            {saving === "error" && (
              <Note tone="warn" title="Your latest answers aren’t saved yet">Keep this page open and check your connection. <button type="button" className="ep-link" onClick={() => void flush()}>Try again</button></Note>
            )}
            <Step {...props} />
          </div>
          <aside className="ep-side" aria-label="Your will">
            <Stepper will={will} current={current} today={today} go={go} saving={saving} />
            {Step.Side && <Step.Side {...props} />}
          </aside>
        </div>
        <EstateFoot />
        <EpDialog open={leaving.status === "blocked"} onOpenChange={(o) => { if (!o) leaving.reset?.(); }} icon={TriangleAlert} title="Leave without saving?"
          footer={<><button type="button" className="ep-btn ep-btn--ghost" onClick={() => { pending.current = null; leaving.proceed?.(); }}>Leave</button>
            <button type="button" className="ep-btn ep-btn--primary" onClick={() => leaving.reset?.()}>Stay</button></>}>
          <p className="ep-text">We couldn’t save your latest answers, so they’ll be lost if you leave now. Check your connection and try again.</p>
        </EpDialog>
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
