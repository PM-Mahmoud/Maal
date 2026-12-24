import { useId, useState } from "react";
import { buildManualTransaction, isoDate } from "../../../../../../shared/transactions-list.mjs";
import { EditorActions } from "./ui";

/** Change the date, amount or direction of a transaction the member entered (same checks as Add transaction). */
export function OwnEntryEditor({ amount, day, saving, onSave }: {
  amount: number;
  day: string;
  saving: boolean;
  onSave: (patch: { amount: number; post_date: string }) => void;
}) {
  const id = useId();
  const [type, setType] = useState<"expense" | "income">(amount > 0 ? "income" : "expense");
  const [value, setValue] = useState(Math.abs(amount).toFixed(2));
  const [date, setDate] = useState(day);
  const [errors, setErrors] = useState<{ amount?: string; date?: string }>({});

  function save() {
    // The description isn't edited here; any text satisfies its check.
    const built = buildManualTransaction({ type, description: "Transaction", amount: value, date, group: "", category: "" });
    if (!built.ok) { setErrors(built.errors); return; }
    setErrors({});
    onSave({ amount: built.body.amount, post_date: built.body.occurred_on });
  }

  return (
    <>
      <div className="td-card td-entry">
        <div className="td-field">
          <label htmlFor={`${id}-type`} className="td-field-label">Type</label>
          <select id={`${id}-type`} className="td-input" value={type} onChange={(e) => setType(e.target.value as "expense" | "income")}>
            <option value="expense">Money out</option>
            <option value="income">Money in</option>
          </select>
        </div>
        <div className="td-field" data-error={Boolean(errors.amount)}>
          <label htmlFor={`${id}-amount`} className="td-field-label">Amount ($)</label>
          <input id={`${id}-amount`} className="td-input mh-amount" inputMode="decimal" value={value} aria-invalid={Boolean(errors.amount)}
            onChange={(e) => { setValue(e.target.value); setErrors((x) => ({ ...x, amount: undefined })); }} />
          {errors.amount && <span className="td-field-err" role="alert">{errors.amount}</span>}
        </div>
        <div className="td-field" data-error={Boolean(errors.date)}>
          <label htmlFor={`${id}-date`} className="td-field-label">Date</label>
          <input id={`${id}-date`} type="date" className="td-input" value={date} max={isoDate(new Date())} aria-invalid={Boolean(errors.date)}
            onChange={(e) => { setDate(e.target.value); setErrors((x) => ({ ...x, date: undefined })); }} />
          {errors.date && <span className="td-field-err" role="alert">{errors.date}</span>}
        </div>
      </div>
      <EditorActions onSave={save} saving={saving} />
    </>
  );
}
