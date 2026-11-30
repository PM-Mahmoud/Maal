import { useEffect, useRef, useState } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, CircleHelp, X } from "lucide-react";
import { toast } from "sonner";
import { MaalLogo } from "@/components/maal/MaalLogo";
import { OPEN_SUPPORT_EVENT } from "@/components/maal/app/AppShell";
import { ESTATE_PATH, WIZARD_PATH, type ActiveEstate, type WizardStep } from "../api";
import { LegalFooter, useEstate, useRefreshEstate } from "../shared";
import { BasicInfo, BasicReview, ChoosePlan, Hub, Relationship, StatePick } from "./steps-basic";
import { Backup, Beneficiaries, DistributionsReview, Executors, ExecutorsReview, Guardians, Split } from "./steps-people";
import { AssetsReview, AssetsSelect } from "./steps-assets";
import { Consent, Done, Instructions, InstructionsAsk, InstructionsReview, Ready, Reviewing } from "./steps-final";
import "../../nav/nav.css";
import "../estate.css";

export type SaveFn = () => Promise<void>;
export type StepProps = {
  state: ActiveEstate;
  /** Move to another step (replaces history for loaders). */
  go: (step: WizardStep, opts?: { replace?: boolean }) => void;
  /** Reload the estate state after a save. */
  refresh: () => Promise<void>;
  /** A step registers how to save its current answers for "Save and close". */
  saveRef: React.MutableRefObject<SaveFn | null>;
};

const WIDE: WizardStep[] = ["choose", "ready"];
const NO_SAVE: WizardStep[] = ["reviewing", "done"];

/** HEL-161 to HEL-165: the full-screen estate plan wizard. */
export function EstateWizard({ step }: { step: WizardStep }) {
  const q = useEstate();
  const refreshQuery = useRefreshEstate();
  const navigate = useNavigate();
  const router = useRouter();
  const saveRef = useRef<SaveFn | null>(null);
  const [closing, setClosing] = useState(false);
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => { saveRef.current = null; mainRef.current?.focus(); window.scrollTo(0, 0); }, [step]);

  // No plan yet → back to the landing page to choose one.
  useEffect(() => {
    if (q.data && !q.data.plan) navigate({ to: ESTATE_PATH, replace: true });
  }, [q.data, navigate]);

  const go: StepProps["go"] = (next, opts) => navigate({ to: WIZARD_PATH, search: { step: next }, replace: opts?.replace });
  const refresh = async () => { await refreshQuery(); };

  async function saveAndClose() {
    setClosing(true);
    try {
      if (saveRef.current) await saveRef.current();
      await refresh();
      navigate({ to: ESTATE_PATH, search: { tab: "overview" } });
    } catch (e) {
      toast.error(e instanceof Error ? `${e.message} Your other answers are saved.` : "Couldn't save this screen.");
      setClosing(false);
    }
  }

  const state = q.data?.plan ? (q.data as ActiveEstate) : null;
  const props = state ? { state, go, refresh, saveRef } : null;

  return (
    <div className="es-wizard es-root" role="dialog" aria-modal="true" aria-label="Estate plan">
      <div className="es-wizard-top">
        <button type="button" className="es-btn es-btn-outline es-btn-sm" onClick={() => router.history.back()}><ArrowLeft aria-hidden /> Back</button>
        <span className="es-wizard-logo"><MaalLogo height={20} /></span>
        <button type="button" className="es-btn es-btn-outline es-btn-sm" onClick={saveAndClose} disabled={closing}>
          {NO_SAVE.includes(step) ? "Close" : closing ? "Saving…" : "Save and close"} <X aria-hidden />
        </button>
      </div>
      <main className="es-wizard-main" data-wide={WIDE.includes(step)} ref={mainRef} tabIndex={-1} style={{ outline: "none" }}>
        {q.isLoading && <div className="es-generating" role="status"><span className="es-spin" aria-hidden /></div>}
        {q.isError && <p className="es-p" role="alert">We couldn't load your estate plan. <button type="button" className="es-link" onClick={() => q.refetch()}>Try again</button></p>}
        {props && <StepView step={step} {...props} />}
      </main>
      <div className="es-wizard-foot">
        <button type="button" className="es-btn es-btn-outline es-btn-sm" onClick={() => window.dispatchEvent(new Event(OPEN_SUPPORT_EVENT))}>
          <CircleHelp aria-hidden /> Support
        </button>
      </div>
      <div style={{ padding: "0 16px 24px", display: "flex", justifyContent: "center" }}><LegalFooter /></div>
    </div>
  );
}

function StepView({ step, ...p }: StepProps & { step: WizardStep }) {
  switch (step) {
    case "choose": return <ChoosePlan {...p} />;
    case "basic": return <BasicInfo {...p} />;
    case "relationship": return <Relationship {...p} />;
    case "state": return <StatePick {...p} />;
    case "basic-review": return <BasicReview {...p} />;
    case "hub": return <Hub {...p} />;
    case "executors": return <Executors {...p} />;
    case "backup": return <Backup {...p} />;
    case "guardians": return <Guardians {...p} />;
    case "executors-review": return <ExecutorsReview {...p} />;
    case "assets": return <AssetsSelect {...p} />;
    case "assets-review": return <AssetsReview {...p} />;
    case "beneficiaries": return <Beneficiaries {...p} />;
    case "split": return <Split {...p} />;
    case "distributions-review": return <DistributionsReview {...p} />;
    case "instructions-ask": return <InstructionsAsk {...p} />;
    case "instructions": return <Instructions {...p} />;
    case "instructions-review": return <InstructionsReview {...p} />;
    case "reviewing": return <Reviewing {...p} />;
    case "ready": return <Ready {...p} />;
    case "consent": return <Consent {...p} />;
    case "done": return <Done {...p} />;
  }
}
