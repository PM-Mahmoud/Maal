import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { CLOSE_AI_EVENT } from "@/components/maal/ai/api";
import { useOptionalTrainingConsent } from "./TrainingConsentProvider";

// One-time notice for users who have not yet been shown the current
// model-training policy (spec D4). Nothing of theirs is eligible until they
// choose; "Allow" records an opt-in, "No thanks" records an opt-out. Opt-in
// only: nothing is used unless the user chooses "Allow". Shown on the first
// HelloMaal AI chat and in Home's Set up list, never above a page.
export function TrainingNotice() {
  const training = useOptionalTrainingConsent();
  const [saveFailed, setSaveFailed] = useState(false);

  if (!training?.consent?.general.needsNotice) return null;
  const { saving, save } = training;

  async function choose(granted: boolean) {
    setSaveFailed(false);
    if (!await save(granted, "notice")) setSaveFailed(true);
  }

  return (
    <div role="region" aria-label="AI improvement notice"
      className="as-consent rp-no-print">
      <p className="as-consent-text">
        <span className="font-semibold">Help improve HelloMaal.</span>{" "}
        Let HelloMaal use de-identified data from your chats, uploads and details you enter to improve its AI? Never bank data from the
        Consumer Data Right. Change it anytime in{" "}
        <Link to="/app/settings/security" onClick={() => window.dispatchEvent(new Event(CLOSE_AI_EVENT))} className="underline underline-offset-2">Privacy &amp; Security</Link>.
        {saveFailed && <span role="alert" className="block mt-1">Couldn’t save your choice. Please try again.</span>}
      </p>
      <div className="as-consent-choices">
        <button type="button" disabled={saving} onClick={() => choose(false)}
          className="as-consent-btn">
          No thanks
        </button>
        <button type="button" disabled={saving} onClick={() => choose(true)}
          className="as-consent-btn" data-tone="ink">
          Allow
        </button>
      </div>
    </div>
  );
}
