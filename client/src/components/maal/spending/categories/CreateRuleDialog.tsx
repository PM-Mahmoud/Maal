import { useEffect, useMemo, useState, type FormEvent } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ChevronDown, X } from "lucide-react";
import { getCategoryGroups, type CategoryGroup } from "@/lib/transactions-depth.functions";
import { applySavedRule, previewRule, saveRule, type Direction } from "../rules/api";
import { ruleTextFor } from "../../../../../../shared/rule-text.mjs";
import "../spending.css";

export type RuleStart = { text: string; direction: Direction; group?: string | null; category?: string | null };

/** What a rule made from this transaction starts with. Uses the bank's own text, which is what rules match. */
export function ruleStartFrom(t: { description?: string | null; amount?: number | string | null }, group?: string | null, category?: string | null): RuleStart {
  const amount = Number(t.amount) || 0;
  return { text: ruleTextFor(t.description), direction: amount < 0 ? "debit" : amount > 0 ? "credit" : "any", group, category };
}

const catValue = (s?: RuleStart) => (s?.group ? JSON.stringify([s.group, s.category && s.category !== s.group ? s.category : ""]) : "");

/**
 * Create rule (Figma 146:6390, mobile sheet 554:146649): "When a
 * transaction's description contains <text>" for money out / in / either,
 * "set the category to <group · category>", optionally applied to the past
 * transactions it matches (live count from the read-only preview endpoint).
 * Matching runs server-side (services/transaction-rules.js).
 *
 * `from` fills it in from one transaction ("Make a rule"). Mount it fresh for
 * each transaction.
 */
export function CreateRuleDialog({ open, onClose, onCreated, from }: {
  open: boolean;
  onClose: () => void;
  onCreated: (message: string) => void;
  from?: RuleStart;
}) {
  const [text, setText] = useState(from?.text ?? "");
  const [dir, setDir] = useState<Direction>(from?.direction ?? "debit");
  const [cat, setCat] = useState(() => catValue(from));
  const [applyPast, setApplyPast] = useState(true);
  const [groups, setGroups] = useState<CategoryGroup[]>([]);
  const [count, setCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => { if (open) void getCategoryGroups().then(setGroups).catch(() => setGroups([])); }, [open]);
  useEffect(() => {
    if (!open) { setText(from?.text ?? ""); setDir(from?.direction ?? "debit"); setCat(catValue(from)); setApplyPast(true); setErr(null); setCount(null); }
  }, [open, from]);

  const [group, category] = useMemo(() => (cat ? (JSON.parse(cat) as [string, string]) : ["", ""]), [cat]);
  const match = text.trim();

  // Live count of past matches (debounced, aborted when the draft changes).
  useEffect(() => {
    if (!open || match.length < 2) { setCount(null); return; }
    const ac = new AbortController();
    const t = setTimeout(() => {
      previewRule({ match_type: "contains", match_text: match, amount_direction: dir, conditions: {} }, { limit: 1, signal: ac.signal })
        .then((r) => setCount(r.total)).catch(() => { /* count is a hint only */ });
    }, 300);
    return () => { clearTimeout(t); ac.abort(); };
  }, [open, match, dir]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (match.length < 2) { setErr("Enter at least 2 characters to match."); return; }
    if (!group) { setErr("Choose a category."); return; }
    setBusy(true);
    setErr(null);
    try {
      const rule = await saveRule({
        match_type: "contains", match_text: match, amount_direction: dir, conditions: {},
        category_group: group, category: category || undefined,
      });
      let applied = 0;
      if (applyPast && count !== 0) applied = await applySavedRule(rule.id, { exclude_ids: [] });
      onCreated(applied > 0
        ? `Rule saved and ${applied.toLocaleString("en-AU")} past transaction${applied === 1 ? "" : "s"} updated.`
        : "Rule saved. New transactions that match will be sorted for you.");
      onClose();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="sp-scrim" />
        <Dialog.Content className="mh sp-dialog" aria-describedby={undefined}>
          <form onSubmit={submit}>
            <div className="sp-dialog-head">
              <Dialog.Title className="sp-h-s">Create rule</Dialog.Title>
              <Dialog.Close className="sp-iconbtn sp-dialog-x" aria-label="Close"><X aria-hidden /></Dialog.Close>
            </div>
            <p className="sp-dialog-lead">When a transaction’s description contains</p>
            <label className="sp-field">
              <span className="sp-field-label">Text to match</span>
              <input className="sp-field-input" value={text} onChange={(e) => setText(e.target.value)} maxLength={120}
                autoComplete="off" placeholder="For example, NETFLIX" autoFocus />
            </label>
            <div className="sp-seg sp-seg--block sp-dialog-seg" role="radiogroup" aria-label="Which transactions">
              {([["debit", "Money out"], ["credit", "Money in"], ["any", "Either"]] as const).map(([v, l]) => (
                <button key={v} type="button" role="radio" aria-checked={dir === v} aria-pressed={dir === v} onClick={() => setDir(v)}>{l}</button>
              ))}
            </div>
            <p className="sp-dialog-lead">Set the category to</p>
            <label className="sp-field sp-field--select">
              <span className="sp-field-label">Category</span>
              <select className="sp-field-input" value={cat} onChange={(e) => setCat(e.target.value)} required>
                <option value="" disabled>Choose a category</option>
                {groups.map((g) => (
                  <optgroup key={g.group} label={g.group}>
                    <option value={JSON.stringify([g.group, ""])}>{g.group}</option>
                    {g.categories.filter((c) => c !== g.group).map((c) => (
                      <option key={c} value={JSON.stringify([g.group, c])}>{g.group} · {c}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <ChevronDown aria-hidden className="sp-field-chev" />
            </label>
            <label className="sp-check">
              <input type="checkbox" checked={applyPast} onChange={(e) => setApplyPast(e.target.checked)} disabled={count === 0 || match.length < 2} />
              <span>{count ? `Also apply to ${count.toLocaleString("en-AU")} past transaction${count === 1 ? "" : "s"}`
                : count === null && match.length >= 2 ? "Also apply to past transactions" : "No past transactions match yet"}</span>
            </label>
            {err && <p className="sp-error" role="alert">{err}</p>}
            <div className="sp-dialog-actions">
              <button type="button" className="sp-btn" onClick={onClose}>Cancel</button>
              <button type="submit" className="sp-btn sp-btn--primary" disabled={busy}>{busy ? "Saving…" : "Save rule"}</button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
