// The /welcome questions about the member and their money. They are the same
// questions, checks and storage as the Financial profile in Financial health,
// so nothing answered here is asked again there. Which ones: WELCOME_STEPS in
// shared/profile-fields.mjs.
import { useEffect, useRef, useState } from "react";
import { getFinancialProfile, type FinancialProfile } from "@/components/maal/settings/api";
import { DetailFields, useSectionForm } from "@/components/maal/health/details/fields";
import { inOrder } from "./inOrder";
import { askedFields, WELCOME_STEPS } from "../../../../../shared/profile-fields.mjs";

export type DetailsStepKey = keyof typeof WELCOME_STEPS;

const COPY: Record<DetailsStepKey, { title: string; lede: string }> = {
  about: { title: "A little about you", lede: "Your answers shape your score and what HelloMaal AI tells you. Leave out anything you’d rather not share." },
  money: { title: "Your money, roughly", lede: "Rough figures are fine. With these, HelloMaal can start working out where you stand." },
};

export function DetailsStep({ step, onNext }: { step: DetailsStepKey; onNext: () => void }) {
  const [fp, setFp] = useState<FinancialProfile | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    inOrder(getFinancialProfile).then((d) => { if (live) setFp(d); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [tries]);

  return (
    <>
      <h1 className="wc-h1">{COPY[step].title}</h1>
      <p className="wc-sub">{COPY[step].lede}</p>
      {fp ? <Questions fp={fp} step={step} onNext={onNext} /> : failed ? (
        <>
          <p className="st-err" role="alert">We couldn’t load these questions. You can try again, or skip them and answer later in Financial health.</p>
          <button type="button" className="hs-btn hs-btn-primary hs-btn-block" onClick={() => setTries((n) => n + 1)}>Try again</button>
        </>
      ) : <p className="wc-fine" role="status">Loading…</p>}
    </>
  );
}

function Questions({ fp, step, onNext }: { fp: FinancialProfile; step: DetailsStepKey; onNext: () => void }) {
  const [saving, setSaving] = useState(false);
  // Skip or Back during a slow save: it still saves, but no longer moves the page.
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  // The list is fixed while this screen is mounted, so the hooks keep their order.
  const parts = WELCOME_STEPS[step].map(({ section, ask }) => {
    const form = useSectionForm(fp, section); // eslint-disable-line react-hooks/rules-of-hooks
    return { section, form, fields: askedFields(section, form.draft, form.ctx, ask) };
  });
  const formError = parts.map((p) => p.form.errors.form).find(Boolean);

  async function submit() {
    if (saving) return;
    setSaving(true);
    let ok = true;
    for (const p of parts) {
      if (p.form.dirty && !(await inOrder(() => p.form.save(p.fields)))) ok = false;
    }
    setSaving(false);
    if (ok && here.current) onNext();
  }

  return (
    <form className="wc-form" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      {parts.map((p) => (
        <DetailFields key={p.section} fields={p.fields} draft={p.form.draft} set={p.form.set} errors={p.form.errors} ctx={p.form.ctx} />
      ))}
      {parts.every((p) => !p.fields.length) && <p className="wc-sub">We already have these from the accounts you added.</p>}
      {formError && <p className="st-err" role="alert">{formError}</p>}
      <button type="submit" className="hs-btn hs-btn-primary hs-btn-block" disabled={saving}>{saving ? "Saving…" : "Next"}</button>
      <p className="wc-fine">You can change your answers any time in Financial health.</p>
    </form>
  );
}
