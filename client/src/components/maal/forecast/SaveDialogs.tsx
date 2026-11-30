import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ChevronRight, X } from "lucide-react";
import type { Change } from "./format";

export function ReviewChangesDialog({ open, onOpenChange, changes, onDiscard, onSave }: {
  open: boolean; onOpenChange: (o: boolean) => void; changes: Change[]; onDiscard: () => void; onSave: () => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fc-overlay" />
        <Dialog.Content className="mh fc-modal fc-modal-sm" aria-describedby={undefined}>
          <div className="fc-modal-head">
            <Dialog.Title className="fc-label m-0">Review changes</Dialog.Title>
            <Dialog.Close className="mh-close ml-auto" aria-label="Close"><X className="size-4" aria-hidden /></Dialog.Close>
          </div>
          <ul className="fc-changes">
            {changes.map((c) => (
              <li key={c.key}>
                <div><strong>{c.label}</strong><span>{c.detail}</span></div>
                <span className="fc-new" data-kind={c.kind}>{c.kind === "new" ? "New" : c.kind === "removed" ? "Removed" : "Changed"}</span>
                <ChevronRight aria-hidden className="fc-chev" />
              </li>
            ))}
          </ul>
          <div className="fc-modal-foot">
            <button type="button" className="mh-btn-outline ml-auto" onClick={onDiscard}>Discard all changes</button>
            <button type="button" className="mh-btn-ink" onClick={onSave}>Save</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function SaveChoiceDialog({ open, onOpenChange, scenarioName, nextName, saving, onSave }: {
  open: boolean; onOpenChange: (o: boolean) => void; scenarioName: string; nextName: string; saving: boolean;
  onSave: (target: "existing" | "new", name: string) => void;
}) {
  const [target, setTarget] = useState<"existing" | "new">("existing");
  const [name, setName] = useState(nextName);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fc-overlay" />
        <Dialog.Content className="mh fc-modal fc-modal-sm" aria-describedby="fc-save-desc">
          <div className="fc-modal-head">
            <Dialog.Title className="fc-label m-0">Save changes</Dialog.Title>
            <Dialog.Close className="mh-close ml-auto" aria-label="Close"><X className="size-4" aria-hidden /></Dialog.Close>
          </div>
          <form className="fc-modal-body" onSubmit={(e) => { e.preventDefault(); onSave(target, name.trim() || nextName); }}>
            <p id="fc-save-desc" className="mh-muted mh-small">Would you like to save this to an existing scenario or create a new one?</p>
            <fieldset className="fc-radios">
              <legend className="sr-only">Save to</legend>
              <label data-checked={target === "existing" || undefined}>
                <input type="radio" name="fc-save" checked={target === "existing"} onChange={() => setTarget("existing")} />
                Existing scenario: {scenarioName}
              </label>
              <label data-checked={target === "new" || undefined}>
                <input type="radio" name="fc-save" checked={target === "new"} onChange={() => setTarget("new")} />
                Create new scenario
              </label>
            </fieldset>
            {target === "new" && (
              <div className="fc-field">
                <label htmlFor="fc-new-name">Scenario name</label>
                <div className="fc-input"><input id="fc-new-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></div>
              </div>
            )}
            <button type="submit" className="mh-btn-ink mh-btn-ink--block" disabled={saving}>{saving ? "Saving…" : "Continue"}</button>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function RenameDialog({ open, onOpenChange, initial, onSave }: { open: boolean; onOpenChange: (o: boolean) => void; initial: string; onSave: (name: string) => void }) {
  const [name, setName] = useState(initial);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fc-overlay" />
        <Dialog.Content className="mh fc-modal fc-modal-sm" aria-describedby={undefined}>
          <div className="fc-modal-head">
            <Dialog.Title className="fc-label m-0">Rename scenario</Dialog.Title>
            <Dialog.Close className="mh-close ml-auto" aria-label="Close"><X className="size-4" aria-hidden /></Dialog.Close>
          </div>
          <form className="fc-modal-body" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onSave(name.trim()); }}>
            <div className="fc-field">
              <label htmlFor="fc-rename">Scenario name</label>
              <div className="fc-input"><input id="fc-rename" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></div>
            </div>
            <button type="submit" className="mh-btn-ink mh-btn-ink--block" disabled={!name.trim()}>Save</button>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
