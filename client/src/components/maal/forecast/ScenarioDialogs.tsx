// Scenario dialogs (Figma page 24): review changes, edit scenario, create
// scenario, forecast methodology, view age and the table info dialog.
import { useState } from "react";
import { ArrowUpRight, Copy, FilePlus2 } from "lucide-react";
import type { Projection, Scenario } from "./api";
import type { Change } from "./format";
import { FcDialog, Segmented, SelectField, TextField, ToggleRow } from "./ui";

export function ReviewChangesDialog({ open, onOpenChange, changes, scenarioName, saving, onDiscard, onSave }: {
  open: boolean; onOpenChange: (o: boolean) => void; changes: Change[]; scenarioName: string; saving: boolean; onDiscard: () => void; onSave: () => void;
}) {
  return (
    <FcDialog open={open} onOpenChange={onOpenChange} label="Review changes" size="sm" footer={<>
      <button type="button" className="fc-btn fc-btn--secondary" onClick={onDiscard}>Discard all changes</button>
      <button type="button" className="fc-btn" onClick={onSave} disabled={saving}>{saving ? "Saving…" : "Save"}</button>
    </>}>
      <p className="fc-lead">These changes aren't saved to {scenarioName} yet.</p>
      <ul className="fc-changes">
        {changes.map((c) => (
          <li key={c.key}>
            <div><strong>{c.label}</strong><span className="mh-amount">{c.before != null ? `${c.before} → ${c.after}` : c.after}</span></div>
            <span className="fc-badge" data-kind={c.kind}>{c.kind === "new" ? "New" : c.kind === "removed" ? "Removed" : "Updated"}</span>
          </li>
        ))}
      </ul>
    </FcDialog>
  );
}

/** Asked when someone leaves, or switches scenario, with changes they haven't saved. */
export function UnsavedDialog({ open, scenarioName, saving, onKeep, onDiscard, onSave }: {
  open: boolean; scenarioName: string; saving: boolean; onKeep: () => void; onDiscard: () => void; onSave: () => void;
}) {
  return (
    <FcDialog open={open} onOpenChange={(o) => { if (!o) onKeep(); }} label="Save your changes?" size="sm" footer={<>
      <button type="button" className="fc-btn fc-btn--secondary" onClick={onDiscard} disabled={saving}>Discard changes</button>
      <button type="button" className="fc-btn" onClick={onSave} disabled={saving}>{saving ? "Saving…" : "Save changes"}</button>
    </>}>
      <p className="fc-lead">Your changes to {scenarioName} aren't saved yet. They'll be lost if you leave without saving.</p>
      <button type="button" className="fc-link" onClick={onKeep}>Keep editing</button>
    </FcDialog>
  );
}

export function EditScenarioDialog({ open, onOpenChange, scenario, canDelete, onSave, onDelete }: {
  open: boolean; onOpenChange: (o: boolean) => void; scenario: Scenario; canDelete: boolean;
  onSave: (patch: { name: string; isPrimary: boolean }) => Promise<void>; onDelete: () => Promise<void>;
}) {
  const [name, setName] = useState(scenario.name);
  const [primary, setPrimary] = useState(scenario.isPrimary);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const dirty = name.trim() !== scenario.name || primary !== scenario.isPrimary;
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } finally { setBusy(false); } };
  return (
    <FcDialog open={open} onOpenChange={onOpenChange} label={confirm ? "Delete scenario" : "Edit scenario"} size="sm" onBack={confirm ? () => setConfirm(false) : undefined} footer={confirm ? <>
      <button type="button" className="fc-btn fc-btn--secondary" onClick={() => setConfirm(false)}>Keep scenario</button>
      <button type="button" className="fc-btn fc-btn--dangerfill" disabled={busy} onClick={() => run(onDelete)}>Delete scenario</button>
    </> : <>
      {canDelete ? <button type="button" className="fc-btn fc-btn--danger" onClick={() => setConfirm(true)}>Delete scenario</button> : <span />}
      <button type="button" className="fc-btn" disabled={!dirty || !name.trim() || busy} onClick={() => run(() => onSave({ name: name.trim(), isPrimary: primary }))}>Save</button>
    </>}>
      {confirm ? (
        <p className="fc-lead">Delete {scenario.name}? Its events and changes go with it. This can't be undone.</p>
      ) : (
        <>
          <TextField label="Scenario title" value={name} onChange={setName} error={name.trim() ? undefined : "Give the scenario a name."} />
          <div className="fc-field">
            <Segmented label="Scenario type" value="individual" onChange={() => {}} options={[{ value: "individual", label: "Individual" }, { value: "joint", label: "Joint · Coming soon" }]} />
            <small>Joint scenarios with your partner's super and accounts are coming soon.</small>
          </div>
          <ToggleRow label="Set as default" checked={primary} disabled={scenario.isPrimary} onChange={setPrimary}
            hint="Your default scenario opens first and feeds your Home summary." />
        </>
      )}
    </FcDialog>
  );
}

export function CreateScenarioDialog({ open, onOpenChange, busy, onDuplicate, onScratch }: {
  open: boolean; onOpenChange: (o: boolean) => void; busy: boolean; onDuplicate: () => void; onScratch: () => void;
}) {
  return (
    <FcDialog open={open} onOpenChange={onOpenChange} label="Create scenario" size="sm">
      <div className="fc-create">
        <div className="fc-create-card">
          <span className="fc-tile"><Copy aria-hidden /></span>
          <strong>Duplicate scenario</strong>
          <p>Copy this scenario, with its events and changes, then try something different.</p>
          <button type="button" className="fc-btn fc-btn--secondary" disabled={busy} onClick={onDuplicate}>Duplicate</button>
        </div>
        <div className="fc-create-card">
          <span className="fc-tile"><FilePlus2 aria-hidden /></span>
          <strong>Start from scratch</strong>
          <p>Begin again from your current accounts and profile, with no events.</p>
          <button type="button" className="fc-btn" disabled={busy} onClick={onScratch}>Create new</button>
        </div>
      </div>
    </FcDialog>
  );
}

const p = (n: number | undefined) => `${Math.round((n ?? 0) * 1000) / 10}%`;

export function MethodologyDialog({ open, onOpenChange, projection }: { open: boolean; onOpenChange: (o: boolean) => void; projection: Projection }) {
  const r = projection.assumptions.nominalReturns;
  const runs = projection.assumptions.monteCarloRuns ?? projection.success?.runs ?? 500;
  const sections = [
    { h: `Cash · ${p(r.cash)} a year`, t: "Bank and savings balances earn this before inflation. Spare cash flow each year adds to cash, then to investments once you hold six months of expenses." },
    { h: `Investments · ${p(r.investments)} a year`, t: "A long-run return for a diversified mix of shares and other assets, before inflation and treated as after tax. Tax on your own investments could make your actual result lower. You can change it in Customise data. Real markets go up and down, which the success % tests." },
    { h: "Super", t: `Your employer pays the Super Guarantee (${p(projection.assumptions.sgRate)}) plus any salary sacrifice, taxed at 15% in the fund and capped at the ${projection.fy} concessional cap. Super grows like investments and opens once you retire after your preservation age (${projection.assumptions.preservationAge}).` },
    { h: `Property · ${p(r.property)} a year`, t: "Homes grow at this rate before inflation. Planned purchases include stamp duty estimated from current state rates, and selling costs come off sale proceeds." },
    { h: "Retirement", t: "From your retirement age you spend the lifestyle you choose. Spending comes from cash and investments first, then super. In pension phase we draw at least the legal minimum each year." },
    { h: "Age Pension", t: `From age ${projection.assumptions.agePensionAge} we apply the Services Australia assets and income tests, including deeming, every year. Your home isn't counted in the assets test.` },
    { h: "Liabilities", t: "Your debts are repaid at the rate and minimum in Accounts, or a typical one if you haven't set them. Those repayments are part of your expenses until each debt is cleared. HECS-HELP is indexed each June and repaid through the tax system from your income. Loans you add with a home purchase show their full interest cost." },
    { h: "Success %", t: `We run your plan through ${runs} market scenarios with different yearly returns. Success is the share of scenarios where your savings last to your planning age and meet any net worth target.` },
  ];
  return (
    <FcDialog open={open} onOpenChange={onOpenChange} label="Forecast methodology" footer={<button type="button" className="fc-btn fc-btn--block" onClick={() => onOpenChange(false)}>Got it</button>}>
      <h2 className="fc-dhero">How the forecast is calculated</h2>
      <p className="fc-lead">Every figure is in {projection.realDollars ? "today's dollars" : "future dollars"}, using {p(projection.assumptions.inflation)} inflation and the {projection.fy} tax, super and Age Pension rules.</p>
      <dl className="fc-method">
        {sections.map((s) => <div key={s.h}><dt>{s.h}</dt><dd>{s.t}</dd></div>)}
      </dl>
      <div className="fc-method-foot">
        <span>Built on Australian rules</span>
        <a href="/security" target="_blank" rel="noopener noreferrer">How HelloMaal uses data and AI<ArrowUpRight aria-hidden className="fc-ext" /></a>
      </div>
    </FcDialog>
  );
}

export function ViewAgeDialog({ open, onOpenChange, current, retirementAge, planningAge, minAge, onSave }: {
  open: boolean; onOpenChange: (o: boolean) => void; current: number; retirementAge: number | null; planningAge: number; minAge: number; onSave: (age: number) => void;
}) {
  const [age, setAge] = useState(String(current));
  const list = Array.from(new Set([40, 50, 60, ...(retirementAge ? [retirementAge] : []), 70, 80, planningAge])).filter((a) => a > minAge && a <= planningAge).sort((a, b) => a - b);
  const label = (a: number) => `Age ${a}${a === retirementAge ? " (retirement)" : ""}${a === planningAge ? " (planning age)" : ""}`;
  return (
    <FcDialog open={open} onOpenChange={onOpenChange} label="View age" size="sm" footer={<button type="button" className="fc-btn fc-btn--block" onClick={() => onSave(Number(age))}>Save</button>}>
      <SelectField label="Show net worth at" value={age} onChange={setAge} options={list.map((a) => ({ value: String(a), label: label(a) }))} />
      <p className="fc-fine">Changes the age shown in the stats above the chart. The forecast still runs to your planning age.</p>
    </FcDialog>
  );
}

export function TableInfoDialog({ open, onOpenChange, realDollars }: { open: boolean; onOpenChange: (o: boolean) => void; realDollars: boolean }) {
  return (
    <FcDialog open={open} onOpenChange={onOpenChange} label="Assets and liabilities table" size="sm" footer={<button type="button" className="fc-btn fc-btn--block" onClick={() => onOpenChange(false)}>Got it</button>}>
      <p className="fc-lead">Your assets and debts by type, from today to your planning age, based on your linked and manual accounts. Each figure is the projected balance at the end of that year, in {realDollars ? "today's" : "future"} dollars.</p>
      <p className="fc-fine">Super shows accumulation before you retire and pension phase after. On a phone the table shows today and the next year; use a larger screen for the full table.</p>
    </FcDialog>
  );
}
