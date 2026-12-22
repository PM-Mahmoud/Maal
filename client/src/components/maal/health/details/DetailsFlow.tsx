// The guided flow: one section per screen, asking only what is still open.
// Each screen saves as it goes, and the score is worked out again at the end.
import { useEffect, useRef, useState, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { CircleCheck, X } from "lucide-react";
import { MaalLogo } from "@/components/maal/MaalLogo";
import { Disclaimer } from "@/components/maal/Disclaimer";
import { openAddAccount } from "@/components/maal/accounts/api";
import type { FinancialProfile, SectionKey } from "@/components/maal/settings/api";
import { askedFields } from "../../../../../../shared/profile-fields.mjs";
import type { HealthData } from "../api";
import { DetailFields, SECTION_META, useSectionForm } from "./fields";
import { RiskPanel } from "./RiskPanel";

export const questions = (n: number) => `${n} ${n === 1 ? "question" : "questions"}`;

export function DetailsFlow({ data, onReload, onClose }: { data: HealthData; onReload: () => Promise<HealthData | null>; onClose: () => void }) {
  const [fp, setFp] = useState(data.details);
  // Sections shown so far, and what each asked, so Back shows the same questions.
  const [seen, setSeen] = useState<{ section: SectionKey; ask: string[] }[]>(() => {
    const first = data.details.sections.find((s) => data.details.missing[s].length);
    return first ? [{ section: first, ask: data.details.missing[first] }] : [];
  });
  const [at, setAt] = useState(0);
  const [result, setResult] = useState<HealthData | "failed" | null>(null);
  const [finishing, setFinishing] = useState(!seen.length);
  const before = useRef(data.score.score);
  const step = finishing ? null : seen[at];
  const waiting = (model: FinancialProfile) => model.sections.filter((s) => model.missing[s].length && !seen.some((x) => x.section === s));

  async function finish() {
    setFinishing(true);
    setResult((await onReload()) ?? "failed");
  }
  useEffect(() => { if (finishing && !result) void finish(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function next(model: FinancialProfile) {
    setFp(model);
    if (at < seen.length - 1) { setAt(at + 1); return; }
    const [section] = waiting(model);
    if (!section) { void finish(); return; }
    setSeen([...seen, { section, ask: model.missing[section] }]);
    setAt(at + 1);
  }
  /** Closing part way still picks up what was saved. */
  function close() {
    if (!finishing && at > 0) void onReload();
    onClose();
  }

  const total = seen.length + waiting(fp).length;
  return (
    <Dialog.Root open onOpenChange={(o) => { if (!o) close(); }}>
      <Dialog.Portal>
        <Dialog.Content className="mh hp st-flow fd-flow" aria-describedby={undefined} tabIndex={-1}
          onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement | null)?.focus(); }}>
          <div className="st-flow-top">
            <MaalLogo height={32} />
            <Dialog.Close className="st-iconbtn st-flow-close" aria-label="Close"><X aria-hidden /></Dialog.Close>
          </div>
          {step ? (
            <>
              <div className="st-stepper">
                <span>Step {at + 1} of {total}</span>
                <div className="st-stepper-bars" aria-hidden>{Array.from({ length: total }, (_, n) => <span key={n} data-on={n <= at} />)}</div>
              </div>
              {step.section === "risk"
                ? <RiskStep onBack={at ? () => setAt(at - 1) : undefined} onSkip={() => next(fp)}
                    onSaved={() => next({ ...fp, missing: { ...fp.missing, risk: [] }, missingCount: fp.missingCount - fp.missing.risk.length })} />
                : <SectionStep key={step.section} fp={fp} section={step.section} ask={step.ask}
                    onBack={at ? () => setAt(at - 1) : undefined} onSkip={() => next(fp)} onSaved={next} />}
            </>
          ) : <Finished before={before.current} result={result} onClose={onClose} />}
          <div className="st-flow-foot"><Disclaimer variant="inline" /></div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function StepHead({ section }: { section: SectionKey }) {
  const ref = useRef<HTMLHeadingElement>(null);
  // Each new screen is announced, and starts at the top.
  useEffect(() => { ref.current?.focus(); ref.current?.closest(".fd-flow")?.scrollTo(0, 0); }, []);
  return (
    <>
      <Dialog.Title asChild><h1 ref={ref} tabIndex={-1}>{SECTION_META[section].label}</h1></Dialog.Title>
      <p>{SECTION_META[section].lede}</p>
    </>
  );
}

function Actions({ onBack, onSkip, children }: { onBack?: () => void; onSkip: () => void; children?: ReactNode }) {
  return (
    <div className="fd-actions">
      {children}
      <div>
        {onBack && <button type="button" className="hp-link" onClick={onBack}>Back</button>}
        <button type="button" className="hp-link" onClick={onSkip}>Skip for now</button>
      </div>
    </div>
  );
}

function SectionStep({ fp, section, ask, onBack, onSkip, onSaved }: {
  fp: FinancialProfile; section: SectionKey; ask: string[]; onBack?: () => void; onSkip: () => void; onSaved: (fp: FinancialProfile) => void;
}) {
  const form = useSectionForm(fp, section);
  const fields = askedFields(section, form.draft, form.ctx, ask);
  async function submit() {
    const saved = await form.save(fields);
    if (saved) onSaved(saved);
  }
  return (
    <form className="st-flow-form" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <StepHead section={section} />
      <DetailFields fields={fields} draft={form.draft} set={form.set} errors={form.errors} ctx={form.ctx} />
      {form.errors.form && <p className="st-err" role="alert">{form.errors.form}</p>}
      <Actions onBack={onBack} onSkip={onSkip}>
        <button type="submit" className="st-btn st-btn--lg st-btn--block" disabled={form.saving}>{form.saving ? "Saving…" : "Save and continue"}</button>
      </Actions>
    </form>
  );
}

function RiskStep({ onBack, onSkip, onSaved }: { onBack?: () => void; onSkip: () => void; onSaved: () => void }) {
  return (
    <div className="st-flow-form">
      <StepHead section="risk" />
      <RiskPanel onSaved={onSaved} />
      <Actions onBack={onBack} onSkip={onSkip} />
    </div>
  );
}

function Finished({ before, result, onClose }: { before: number | null; result: HealthData | "failed" | null; onClose: () => void }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => { ref.current?.focus(); }, [result]);
  if (!result) {
    return <div className="st-flow-form st-flow-done" aria-busy="true"><Dialog.Title asChild><h1 ref={ref} tabIndex={-1}>Working out your score…</h1></Dialog.Title></div>;
  }
  if (result === "failed") {
    return (
      <div className="st-flow-form st-flow-done">
        <Dialog.Title asChild><h1 ref={ref} tabIndex={-1}>Your details are saved</h1></Dialog.Title>
        <p>We couldn’t work out your score just now. Refresh Financial health in a moment to see it.</p>
        <div className="fd-actions"><button type="button" className="st-btn st-btn--lg st-btn--block" onClick={onClose}>Back to Financial health</button></div>
      </div>
    );
  }
  const { score } = result.score;
  const left = result.details.missingCount;
  const moved = score !== null && before !== null && score !== before;
  return (
    <div className="st-flow-form st-flow-done">
      {score === null ? null : <CircleCheck aria-hidden />}
      <Dialog.Title asChild>
        <h1 ref={ref} tabIndex={-1}>{score === null ? "Your details are saved" : before === null ? "Your score is ready" : "Your score is up to date"}</h1>
      </Dialog.Title>
      {score !== null && <p className="fd-score"><b>{score}</b><span>out of 100</span></p>}
      <p>
        {score === null ? `Your score still needs ${result.score.needs.slice(0, 2).map((n) => n.add.join(" and ")).filter(Boolean).join(", and ") || "a few more details"}.`
          : moved ? `It was ${before} before you added these details.` : "Your score, your steps and HelloMaal AI now use these details."}
        {left > 0 ? ` You skipped ${questions(left)}, and you can answer ${left === 1 ? "it" : "them"} any time.` : ""}
      </p>
      <div className="fd-actions">
        <button type="button" className="st-btn st-btn--lg st-btn--block" onClick={onClose}>{score === null ? "Back to Financial health" : "See my score"}</button>
        {score === null && <button type="button" className="st-btn st-btn--lg st-btn--block st-btn--secondary" onClick={() => { onClose(); openAddAccount(); }}>Add an account</button>}
      </div>
    </div>
  );
}
