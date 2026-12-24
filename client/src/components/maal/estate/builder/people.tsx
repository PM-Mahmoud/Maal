import { useState, type ReactNode } from "react";
import { ChevronDown, Pencil, Trash2, UserPlus } from "lucide-react";
import {
  addShare, bpsText, equalSplit, fullName, MAX_PEOPLE, partnerOf, personById, relLabel, RELATIONSHIPS, removeShare, setShare, topUpShares, TOTAL_BPS,
  type Person, type Share, type Will,
} from "../../../../../../shared/estate-will.mjs";
import { Avatar, PersonDialog, SelectField } from "../parts";
import { AllocBar, PctInput, Sec } from "./common";
import type { StepProps } from "./WillBuilder";

export const addPerson = (w: Will, p: Person): Will => ({ ...w, people: w.people.some((x) => x.id === p.id) ? w.people.map((x) => (x.id === p.id ? p : x)) : [...w.people, p].slice(0, MAX_PEOPLE) });

/** Take someone out of the will altogether: every role, share, gift and bequest. */
export function removePerson(w: Will, id: string): Will {
  const clear = (v: string | null) => (v === id ? null : v);
  return {
    ...w,
    people: w.people.filter((p) => p.id !== id),
    executors: { executor: clear(w.executors.executor), backup: clear(w.executors.backup), guardian: clear(w.executors.guardian), attorney: clear(w.executors.attorney), enduringGuardian: clear(w.executors.enduringGuardian) },
    inherits: {
      ...w.inherits, mode: partnerOf(w)?.id === id ? "shares" : w.inherits.mode, shares: removeShare(w.inherits.shares, id),
      backup: removeShare(w.inherits.backup, id), gifts: w.inherits.gifts.filter((g) => g.personId !== id),
    },
    islamic: { ...w.islamic, bequests: w.islamic.bequests.filter((q) => q.personId !== id) },
  };
}

export function PersonRow({ p, sub, onEdit, onRemove, end }: { p: Person; sub: string; onEdit?: () => void; onRemove?: () => void; end?: ReactNode }) {
  return (
    <li className="ep-item">
      <Avatar p={p} />
      <span className="ep-item-text"><span className="ep-item-title">{fullName(p)}</span><span className="ep-item-sub">{sub}</span></span>
      <span className="ep-item-end">
        {end}
        {onEdit && <button type="button" className="ep-iconbtn" aria-label={`Edit ${fullName(p)}`} onClick={onEdit}><Pencil aria-hidden /></button>}
        {onRemove && <button type="button" className="ep-iconbtn" aria-label={`Remove ${fullName(p)}`} onClick={onRemove}><Trash2 aria-hidden /></button>}
      </span>
    </li>
  );
}

/** Everyone added so far, to correct their details or take them out of the will altogether. */
export function EditPeople({ will, update, charities }: { will: Will; update: StepProps["update"]; charities?: boolean }) {
  const [open, setOpen] = useState(false);
  const [person, setPerson] = useState<Person | null>(null);
  const people = will.people.filter((p) => charities || p.relationship !== "charity");
  if (!people.length) return null;
  return (
    <div className="ep-explain">
      <button type="button" className="ep-explain-head" aria-expanded={open} onClick={() => setOpen(!open)}>Edit or remove people ({people.length})<ChevronDown aria-hidden /></button>
      {open && (
        <div className="ep-stack">
          <p className="ep-small">Removing someone takes them out of every part of your will.</p>
          <ul className="ep-list">
            {people.map((p) => <PersonRow key={p.id} p={p} sub={relLabel(p.relationship)} onEdit={() => setPerson(p)} onRemove={() => update((w) => removePerson(w, p.id))} />)}
          </ul>
        </div>
      )}
      <PersonDialog open={!!person} onOpenChange={(o) => !o && setPerson(null)} person={person} islamic={will.willType === "islamic"}
        relationships={Object.keys(RELATIONSHIPS).filter((r) => (r === "charity") === (person?.relationship === "charity"))}
        onSave={(p) => update((w) => addPerson(w, p))} />
    </div>
  );
}

/** People and charities with a share each. Shares nobody typed take what's left, so the total stays at 100%. */
export function ShareList({ will, title, shares, onChange, people, onAdd, error }: {
  will: Will; title: string; shares: Share[]; onChange: (s: Share[]) => void; people: Person[]; onAdd: () => void; error?: string;
}) {
  const total = shares.reduce((s, x) => s + x.bps, 0);
  const left = TOTAL_BPS - total;
  const typed = shares.some((s) => s.typed);
  const none = left === 0 ? shares.find((s) => !s.typed && !s.bps) : undefined;
  const candidates = people.filter((p) => !shares.some((s) => s.personId === p.id));
  return (
    <Sec title={title} count={`${bpsText(total)} shared`} none={total !== TOTAL_BPS}
      action={shares.length > 1 ? <button type="button" className="ep-link" onClick={() => onChange(equalSplit(shares.map((s) => s.personId)))}>Split equally</button> : undefined}>
      <AllocBar parts={shares.map((s) => s.bps)} free={Math.max(0, left)} label={`${bpsText(total)} of your estate shared`} />
      <ul className="ep-list">
        {shares.map((s) => {
          const p = personById(will, s.personId);
          if (!p) return null;
          return <PersonRow key={s.personId} p={p} sub={`${relLabel(p.relationship)}${typed && !s.typed ? " · gets what’s left" : ""}`}
            end={<PctInput label={`Share for ${fullName(p)}`} bps={s.bps} onChange={(b) => onChange(setShare(shares, s.personId, b))} />}
            onRemove={() => onChange(removeShare(shares, s.personId))} />;
        })}
      </ul>
      {shares.length > 1 && left > 0 && (
        <div className="ep-row ep-row--wrap" role="status">
          <span className="ep-small">{bpsText(left)} isn’t shared yet.</span>
          <button type="button" className="ep-link" onClick={() => onChange(topUpShares(shares))}>Share it equally</button>
        </div>
      )}
      {shares.length === 1 && left > 0 && <p className="ep-small" role="status">Add someone else and they’ll get the other {bpsText(left)}.</p>}
      {none && <p className="ep-small" role="status">The other shares already use 100%. Lower one and {fullName(personById(will, none.personId))} gets the rest.</p>}
      {left < 0 && <p className="ep-err" role="status">That’s {bpsText(total)}. Lower a share by {bpsText(-left)}.</p>}
      {candidates.length > 0 && (
        <SelectField label="Add someone you’ve already named" value="" placeholder="Choose a person…" onChange={(id) => id && onChange(addShare(shares, id))}
          options={candidates.map((p) => ({ value: p.id, label: `${fullName(p)} · ${relLabel(p.relationship)}` }))} />
      )}
      <button type="button" className="ep-link" onClick={onAdd}><UserPlus aria-hidden />Add a person or charity</button>
      {error && left >= 0 && <p className="ep-err">{error}</p>}
    </Sec>
  );
}
