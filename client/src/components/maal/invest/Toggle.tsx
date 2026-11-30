import { useId } from "react";

/**
 * Small on/off switch in the Invest style (black when on). The visible text
 * names the switch via aria-labelledby; clicking the text also toggles it.
 * (Not a <label>: a label around a button re-dispatches the click and
 * toggles twice.)
 */
export function Toggle({ checked, onChange, label, id }: {
  checked: boolean; onChange: (v: boolean) => void; label: string; id?: string;
}) {
  const auto = useId();
  const textId = `${id || auto}-label`;
  return (
    <span className="iv-toggle">
      <span id={textId} onClick={() => onChange(!checked)}>{label}</span>
      <button id={id} type="button" role="switch" aria-checked={checked} aria-labelledby={textId} className="iv-switch" onClick={() => onChange(!checked)}>
        <i aria-hidden />
      </button>
    </span>
  );
}
