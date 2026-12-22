// Edit one section of the Financial profile without leaving Financial health.
import { Drawer } from "@/components/maal/settings/ui";
import type { FinancialProfile, SectionKey } from "@/components/maal/settings/api";
import { DetailFields, PartnerRow, SECTION_META, useSectionForm } from "./fields";
import { RiskPanel } from "./RiskPanel";

type Props = { fp: FinancialProfile; section: SectionKey; onClose: () => void; onSaved: () => void };

export function DetailsDrawer(props: Props) {
  return props.section === "risk" ? <RiskDrawer {...props} /> : <SectionDrawer key={props.section} {...props} />;
}

function RiskDrawer({ onClose, onSaved }: Props) {
  return (
    <Drawer open onOpenChange={(o) => { if (!o) onClose(); }} title={SECTION_META.risk.label} description={SECTION_META.risk.lede}>
      <RiskPanel onSaved={onSaved} />
    </Drawer>
  );
}

function SectionDrawer({ fp, section, onClose, onSaved }: Props) {
  const form = useSectionForm(fp, section);
  async function submit() {
    if (await form.save(form.all)) onSaved();
  }
  return (
    <Drawer open onOpenChange={(o) => { if (!o) onClose(); }} title={SECTION_META[section].label} description={SECTION_META[section].lede}
      footer={
        <>
          {form.errors.form && <p className="st-err fd-form-err" role="alert">{form.errors.form}</p>}
          <button type="submit" form="fd-section" className="st-btn st-btn--lg st-btn--block" disabled={form.saving}>{form.saving ? "Saving…" : "Save"}</button>
        </>
      }>
      <form id="fd-section" className="fd-form" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <DetailFields fields={form.all} draft={form.draft} set={form.set} errors={form.errors} ctx={form.ctx} />
        {section === "dependants" && fp.partner && <PartnerRow name={fp.partner.name} />}
      </form>
    </Drawer>
  );
}
