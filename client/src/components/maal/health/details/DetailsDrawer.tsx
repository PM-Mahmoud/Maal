// Edit one section of the Financial profile without leaving Financial health.
import { useState } from "react";
import { ConfirmDialog, Drawer } from "@/components/maal/settings/ui";
import { isoToAu, type FinancialProfile, type SectionKey } from "@/components/maal/settings/api";
import { DetailFields, FromProfile, SECTION_META, useSectionForm } from "./fields";
import { RiskPanel } from "./RiskPanel";

type Props = { fp: FinancialProfile; section: SectionKey; onClose: () => void; onSaved: () => void };

export function DetailsDrawer(props: Props) {
  return props.section === "risk" ? <RiskDrawer {...props} /> : <SectionDrawer key={props.section} {...props} />;
}

function RiskDrawer({ onClose, onSaved }: Props) {
  return (
    <Drawer focusPanel open onOpenChange={(o) => { if (!o) onClose(); }} title={SECTION_META.risk.label} description={SECTION_META.risk.lede}>
      <RiskPanel onSaved={onSaved} />
    </Drawer>
  );
}

function SectionDrawer({ fp, section, onClose, onSaved }: Props) {
  const form = useSectionForm(fp, section);
  const [asking, setAsking] = useState(false);
  // Once saved, the birthday is changed in Profile only.
  const born = section === "dependants" ? isoToAu(fp.values.dependants.date_of_birth) : "";
  const fields = born ? form.all.filter((f) => f.key !== "date_of_birth") : form.all;
  const close = () => (form.dirty ? setAsking(true) : onClose());
  async function submit() {
    if (await form.save(fields)) onSaved();
  }
  return (
    <>
    <Drawer focusPanel open onOpenChange={(o) => { if (!o) close(); }} title={SECTION_META[section].label} description={SECTION_META[section].lede}
      footer={
        <>
          {form.errors.form && <p className="st-err fd-form-err" role="alert">{form.errors.form}</p>}
          <button type="submit" form="fd-section" className="st-btn st-btn--lg st-btn--block" disabled={form.saving}>{form.saving ? "Saving…" : "Save"}</button>
        </>
      }>
      <form id="fd-section" className="fd-form" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {born && <FromProfile label="Date of birth" value={born} />}
        <DetailFields fields={fields} draft={form.draft} set={form.set} errors={form.errors} ctx={form.ctx} />
        {section === "dependants" && fp.partner && <FromProfile label="Partner" value={fp.partner.name} />}
      </form>
    </Drawer>
    <ConfirmDialog open={asking} onOpenChange={setAsking} title="Discard your changes?" description="What you changed here hasn’t been saved."
      actions={<>
        <button type="button" className="st-btn st-btn--secondary" onClick={onClose}>Discard</button>
        <button type="button" className="st-btn" onClick={() => setAsking(false)}>Keep editing</button>
      </>} />
    </>
  );
}
