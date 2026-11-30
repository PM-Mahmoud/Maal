import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { aud, estateApi, type AssetItem } from "../api";
import { AssetBar, AssetRows, SuperNote } from "../shared";
import { Kicker, Next, errorText } from "./steps-basic";
import type { StepProps } from "./EstateWizard";

/** HEL-163: choose which of the user's assets the plan covers. */
export function AssetsSelect({ state, go, saveRef }: StepProps) {
  const selectable = state.assets.items.filter((i) => i.selectable);
  const [picked, setPicked] = useState<Record<string, boolean>>(() => Object.fromEntries(selectable.map((i) => [i.key, i.included])));
  const [busy, setBusy] = useState(false);
  const save = () => estateApi.saveAssets(picked);
  useEffect(() => { saveRef.current = async () => { await save(); }; });
  const count = selectable.filter((i) => picked[i.key]).length;
  const total = selectable.filter((i) => picked[i.key]).reduce((t, i) => t + i.value, 0);
  const all = count === selectable.length && count > 0;
  const items: AssetItem[] = state.assets.items.map((i) => ({ ...i, included: i.selectable ? !!picked[i.key] : false }));

  return (
    <div className="es-q">
      <Kicker>Assets</Kicker>
      <h1>Add assets to your plan.</h1>
      <p>Choose the accounts and assets you'd like listed in your plan. Your will covers everything you own at your death; this list helps your executor and our will provider.</p>
      <div className="es-card es-q-wide">
        <div className="es-card-head">
          <p className="es-label">Assets</p>
          <span className="es-actions"><Link className="es-link" to="/app/assets" search={{ add: "asset" }}><Plus aria-hidden style={{ width: 12, height: 12, verticalAlign: -1 }} /> Add assets</Link></span>
        </div>
        <div className="es-card-body">
          {selectable.length > 0 && (
            <label className="es-check" style={{ justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ display: "inline-flex", gap: 10, alignItems: "center" }}>
                <input type="checkbox" checked={all} onChange={(e) => setPicked(Object.fromEntries(selectable.map((i) => [i.key, e.target.checked])))} />
                {count ? `${count} of ${selectable.length} selected` : "Select all"}
              </span>
              <span className="es-small es-muted">Selected assets <strong style={{ color: "var(--mh-ink)", fontWeight: 500 }}>{aud(total)}</strong></span>
            </label>
          )}
          {items.length ? (
            <AssetRows items={items} control={(i) => i.selectable ? (
              <input type="checkbox" aria-label={`Include ${i.name}`} checked={!!picked[i.key]} onChange={(e) => setPicked({ ...picked, [i.key]: e.target.checked })} style={{ width: 18, height: 18, accentColor: "var(--mh-btn)" }} />
            ) : <span style={{ width: 18 }} aria-hidden />} />
          ) : (
            <p className="es-p es-muted">You haven't added any accounts or assets yet. You can continue and add them later.</p>
          )}
          <SuperNote />
        </div>
      </div>
      <Next busy={busy} onClick={async () => {
        setBusy(true);
        try { await save(); go("assets-review"); } catch (e) { toast.error(errorText(e)); } finally { setBusy(false); }
      }} />
    </div>
  );
}

export function AssetsReview({ state, go, refresh }: StepProps) {
  useEffect(() => { void refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="es-q">
      <Kicker>Assets</Kicker>
      <h1>You've entered all your assets. Everything look good?</h1>
      <div className="es-card es-q-wide">
        <div className="es-card-head">
          <p className="es-label">Assets</p>
          <span className="es-actions"><button type="button" className="es-btn es-btn-outline es-btn-sm" onClick={() => go("assets")}>Edit</button></span>
        </div>
        <div className="es-card-body">
          <div className="es-total"><span className="es-small es-muted">Estimated value (before debts)</span><strong>{aud(state.assets.totals.selected)}</strong></div>
          <AssetBar assets={state.assets} />
          <AssetRows items={state.assets.items} onlyIncluded />
        </div>
      </div>
      <Next label="Looks good" onClick={() => go("hub")} />
    </div>
  );
}
