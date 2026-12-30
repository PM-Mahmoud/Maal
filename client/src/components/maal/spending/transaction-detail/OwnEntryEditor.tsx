import { DateField, NumberField, SelectField } from "../../form/Field";
import { useState } from "react";
import { buildManualTransaction, isoDate } from "../../../../../../shared/transactions-list.mjs";
import { EditorActions } from "./ui";

/** Change the date, amount or direction of a transaction the member entered (same checks as Add transaction). */
export function OwnEntryEditor({ amount, day, saving, onSave }: {
  amount: number;
  day: string;
  saving: boolean;
  onSave: (patch: { amount: number; post_date: string }) => void;
}) {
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
        <SelectField label="Type" value={type} onChange={(v) => setType(v as "expense" | "income")}
          options={[{ value: "expense", label: "Money out" }, { value: "income", label: "Money in" }]} />
        <NumberField label="Amount" dollars value={value} error={errors.amount}
          onChange={(v) => { setValue(v); setErrors((x) => ({ ...x, amount: undefined })); }} />
        <DateField label="Date" value={date} max={isoDate(new Date())} error={errors.date}
          onChange={(v) => { setDate(v); setErrors((x) => ({ ...x, date: undefined })); }} />
      </div>
      <EditorActions onSave={save} saving={saving} />
    </>
  );
}
