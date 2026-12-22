import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Toaster } from "sonner";
import { CircleAlert, CircleCheck, X } from "lucide-react";

// Notices (DESIGN.md section 4): one look on every page, always at the top
// right of the screen, with the X at the notice's top right. The styles live
// in src/glass.css (.mh-toast).

const CORNER_ID = "mh-notices";

/**
 * Draws `toast(…)` calls. Pages that send notices to their own list pass its
 * id. The root's one also keeps the corner that hand-drawn notices share, so
 * they stack, and screen readers already know the region when one arrives.
 */
export function Notices({ id }: { id?: string }) {
  return (
    <>
    {!id && createPortal(<div id={CORNER_ID} className="mh mh-toast-spot" aria-live="polite" />, document.body)}
      <Toaster id={id} position="top-right" closeButton offset={16} mobileOffset={16}
      icons={{
        success: <CircleCheck aria-hidden />, error: <CircleAlert aria-hidden />,
        warning: <CircleAlert aria-hidden />, close: <X aria-hidden />,
      }}
      toastOptions={{
        unstyled: true, closeButtonAriaLabel: "Dismiss",
        classNames: {
          toast: "mh mh-toast", icon: "mh-toast-icon", content: "mh-toast-text", title: "mh-toast-title",
          description: "mh-toast-sub", actionButton: "mh-toast-action", closeButton: "mh-toast-x",
        },
      }} />
    </>
  );
}

/** Puts hand-drawn notices in the shared top right corner. */
export function NoticeSpot({ children }: { children: ReactNode }) {
  return createPortal(children, document.getElementById(CORNER_ID) ?? document.body);
}

/**
 * A notice whose state lives in the page or panel that raised it. `inPanel` is
 * for one raised inside a side panel that traps focus: it stays in the panel,
 * under the panel's header, so the keyboard can reach its buttons.
 */
export function Notice({ title, text, tone = "ok", action, onClose, inPanel }: {
  title: ReactNode;
  text?: ReactNode;
  tone?: "ok" | "error";
  action?: { label: string; onClick: () => void };
  onClose?: () => void;
  inPanel?: boolean;
}) {
  const Icon = tone === "error" ? CircleAlert : CircleCheck;
  const notice = (
    <div className="mh-toast" data-tone={tone} data-in-panel={inPanel} role={tone === "error" ? "alert" : inPanel ? "status" : undefined}>
      <span className="mh-toast-icon"><Icon aria-hidden /></span>
      <div className="mh-toast-text">
        <div>{title}</div>
        {text && <div className="mh-toast-sub">{text}</div>}
      </div>
      {action && <button type="button" className="mh-toast-action" onClick={action.onClick}>{action.label}</button>}
      {onClose && <button type="button" className="mh-toast-x" onClick={onClose} aria-label="Dismiss"><X aria-hidden /></button>}
    </div>
  );
  return inPanel ? notice : <NoticeSpot>{notice}</NoticeSpot>;
}
