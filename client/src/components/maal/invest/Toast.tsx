import { useEffect } from "react";
import { Check, X } from "lucide-react";

/** Bottom-right confirmation toast with an optional action ("Add another"). */
export function Toast({ message, onClose, action }: {
  message: string | null;
  onClose: () => void;
  action?: { label: string; onClick: () => void };
}) {
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(onClose, 6000);
    return () => clearTimeout(t);
  }, [message, onClose]);
  if (!message) return null;
  return (
    <div className="iv-toast" role="status" aria-live="polite">
      <Check className="iv-toast-icon" aria-hidden />
      <span>{message}</span>
      {action && <button type="button" className="iv-toast-btn" onClick={action.onClick}>{action.label}</button>}
      <button type="button" className="iv-icon-btn" onClick={onClose} aria-label="Dismiss"><X aria-hidden /></button>
    </div>
  );
}
