import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Ban, ExternalLink, Sparkles, X } from "lucide-react";
import guide from "../../../../../../shared/cancel-guide.json";
import { findCancelGuide } from "../../../../../../shared/cancel-guide.mjs";
import { parseDay } from "../../../../../../shared/recurring.mjs";

export type CancelGuideEntry = {
  id: string;
  name: string;
  url: string;
  steps: string[];
  note?: string | null;
  reviewed: string;
};

/** The checked guide entry for a merchant name, or null (HEL-312). */
export function cancelGuideFor(merchant: string): CancelGuideEntry | null {
  return findCancelGuide(merchant, guide.entries) as CancelGuideEntry | null;
}

/**
 * "How to cancel" (HEL-312): the merchant's own steps and a link to its
 * cancellation page, from shared/cancel-guide.json. HelloMaal never cancels
 * for the member. Merchants not in the guide go to Ask HelloMaal instead.
 */
export function CancelGuideDialog({ merchant, entry, onClose, onAsk, onMarkCancelled }: {
  merchant: string;
  entry: CancelGuideEntry;
  onClose: () => void;
  onAsk: () => void;
  /** Shown when the item can still be marked cancelled. */
  onMarkCancelled?: () => void;
}) {
  const checked = parseDay(entry.reviewed)?.toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" });
  return (
    <DialogPrimitive.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="ss-scrim" />
        <DialogPrimitive.Content className="mh-shell rc-dialog rc-guide" aria-describedby="rc-guide-steps">
          <header className="rc-dialog-head">
            <DialogPrimitive.Title className="ss-eyebrow">How to cancel {entry.name}</DialogPrimitive.Title>
            <DialogPrimitive.Close className="ss-iconbtn ss-close" aria-label="Close">
              <X aria-hidden />
            </DialogPrimitive.Close>
          </header>
          <div className="rc-guide-body">
            <ol id="rc-guide-steps" className="rc-guide-steps">
              {entry.steps.map((s, i) => <li key={i}>{s}</li>)}
            </ol>
            {entry.note && <p className="rc-guide-note">{entry.note}</p>}
            <a className="sp-btn sp-btn--primary rc-guide-open" href={entry.url} target="_blank" rel="noopener noreferrer">
              Open {entry.name}’s cancellation page<ExternalLink aria-hidden />
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
            <p className="sp-muted sp-small rc-guide-fine">
              We checked these steps on {entry.name}’s own page on {checked}. Only {entry.name} can cancel your subscription: HelloMaal can’t do it for you.
              {merchant.trim().toLowerCase() !== entry.name.toLowerCase() && <> Shown because this payment is to “{merchant}”.</>}
            </p>
            <div className="rc-guide-more">
              {onMarkCancelled && (
                <button type="button" className="sp-btn sp-btn--line sp-btn--sm" onClick={onMarkCancelled}><Ban aria-hidden />I’ve cancelled it</button>
              )}
              <button type="button" className="sp-link rc-guide-ask" onClick={onAsk}><Sparkles aria-hidden />Ask HelloMaal instead</button>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
