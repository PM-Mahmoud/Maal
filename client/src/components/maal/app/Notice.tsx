import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Toaster } from "sonner";
import { CircleAlert, CircleCheck, X } from "lucide-react";

// Notices (DESIGN.md section 4): one look on every page, always at the top
// right of the screen, with the X at the notice's top right. The styles live
// in src/glass.css (.mh-toast).

/** Draws `toast(…)` calls. Pages that send notices to their own list pass its id. */
export function Notices({ id }: { id?: string }) {
  return (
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
  );
}

/** The fixed corner that notices drawn by hand sit in, above any open panel. */
export function NoticeSpot({ children }: { children: ReactNode }) {
  return createPortal(<div className="mh mh-toast-spot">{children}</div>, document.body);
}

/** A notice whose state lives in the page or panel that raised it. */
export function Notice({ title, text, tone = "ok", action, onClose }: {
  title: ReactNode;
  text?: ReactNode;
  tone?: "ok" | "error";
  action?: { label: string; onClick: () => void };
  onClose?: () => void;
}) {
  const Icon = tone === "error" ? CircleAlert : CircleCheck;
  return (
    <NoticeSpot>
      <div className="mh-toast" data-tone={tone} role={tone === "error" ? "alert" : "status"}>
        <span className="mh-toast-icon"><Icon aria-hidden /></span>
        <div className="mh-toast-text">
          <div>{title}</div>
          {text && <div className="mh-toast-sub">{text}</div>}
        </div>
        {action && <button type="button" className="mh-toast-action" onClick={action.onClick}>{action.label}</button>}
        {onClose && <button type="button" className="mh-toast-x" onClick={onClose} aria-label="Dismiss"><X aria-hidden /></button>}
      </div>
    </NoticeSpot>
  );
}
