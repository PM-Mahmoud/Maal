import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Banknote, Building2, Gem, LineChart, PiggyBank } from "lucide-react";
import type { CSSProperties } from "react";
import { InstitutionLogo } from "@/components/maal/InstitutionLogo";
import { Disclaimer } from "@/components/maal/Disclaimer";
import { categoryPair, lightDark } from "../../../../../shared/category-colours.mjs";
import { aud, estateApi, type AssetGroup, type AssetItem, type Assets, type Draft, type EstateState } from "./api";

export const ESTATE_QUERY = ["estate-planning"] as const;

export function useEstate() {
  return useQuery({ queryKey: ESTATE_QUERY, queryFn: estateApi.load, staleTime: 15_000 });
}

export function useSetEstate() {
  const qc = useQueryClient();
  return (s: EstateState) => qc.setQueryData(ESTATE_QUERY, s);
}

export function useRefreshEstate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ESTATE_QUERY });
}

export const LEGAL_LINE = "HelloMaal does not provide legal advice; your will is prepared and reviewed by our licensed partner.";
export const DRAFT_LABEL = "Draft will — not valid until reviewed by our will provider and signed with two witnesses";

/** Legal line + the mandatory Maal disclaimer. On every Estate planning page. */
export function LegalFooter({ credit }: { credit?: boolean }) {
  return (
    <div className="es-legal">
      <p>{LEGAL_LINE}</p>
      <Disclaimer variant="inline" />
      {credit && (
        <p>
          Photo: <a href="https://unsplash.com/photos/xzPMUMDDsfk" target="_blank" rel="noopener noreferrer">Joel &amp; Jasmin Førestbird / Unsplash</a>
        </p>
      )}
    </div>
  );
}

export function DraftBand({ text = DRAFT_LABEL }: { text?: string }) {
  return (
    <p className="es-draft-band" role="note">
      <AlertTriangle aria-hidden /> <span>{text}</span>
    </p>
  );
}

// Category colours (shared/category-colours.mjs) for the asset groups.
const GROUP_CATEGORY: Record<AssetGroup, string> = {
  cash: "Financial",
  investments: "Travel & Lifestyle",
  property: "Food & Dining",
  other: "Savings & Investments",
  super: "Transfers",
};
export const groupColour = (g: AssetGroup) => lightDark(categoryPair(GROUP_CATEGORY[g]));
const GROUP_LABEL: Record<AssetGroup, string> = { cash: "Cash", investments: "Investments", property: "Property", other: "Other", super: "Super" };
const GROUP_ORDER: AssetGroup[] = ["cash", "investments", "property", "other", "super"];

export function AssetBar({ assets }: { assets: Assets }) {
  if (!assets.segments.length) return null;
  return (
    <>
      <div className="es-bar" role="img" aria-label={assets.segments.map((s) => `${s.label} ${Math.round(s.percent)}%`).join(", ")}>
        {assets.segments.map((s) => <span key={s.group} style={{ width: `${s.percent}%`, background: groupColour(s.group) }} />)}
      </div>
      <ul className="es-legend">
        {assets.segments.map((s) => (
          <li key={s.group}><span className="es-dot" style={{ background: groupColour(s.group) }} aria-hidden />{s.label}</li>
        ))}
      </ul>
    </>
  );
}

function AssetIcon({ item }: { item: AssetItem }) {
  if (item.institution) return <InstitutionLogo name={item.institution} size={28} />;
  const Icon = { cash: Banknote, investments: LineChart, property: Building2, other: Gem, super: PiggyBank }[item.group];
  return <span className="es-asset-icon" style={{ color: groupColour(item.group) } as CSSProperties}><Icon aria-hidden /></span>;
}

/** Grouped asset rows. `render` adds a control (checkbox) to the left; `onlyIncluded` hides the rest. */
export function AssetRows({ items, onlyIncluded, control }: {
  items: AssetItem[];
  onlyIncluded?: boolean;
  control?: (item: AssetItem) => React.ReactNode;
}) {
  const shown = onlyIncluded ? items.filter((i) => i.included || i.group === "super") : items;
  return (
    <>
      {GROUP_ORDER.map((g) => {
        const rows = shown.filter((i) => i.group === g);
        if (!rows.length) return null;
        return (
          <div key={g}>
            <p className="es-group-label">{GROUP_LABEL[g]}</p>
            <ul className="es-rows">
              {rows.map((i) => (
                <li key={i.key} className="es-row" data-off={!i.included}>
                  {control?.(i)}
                  <AssetIcon item={i} />
                  <span className="es-row-name">
                    {i.name}
                    {i.group === "super" && <small>Passes by your super fund's death benefit nomination, not your will</small>}
                  </span>
                  <span className="es-row-value">{aud(i.value)}</span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </>
  );
}

export function SuperNote() {
  return (
    <p className="es-hint">
      Super and jointly held assets usually pass outside your will. Super is paid by your fund, usually under a binding death benefit nomination you make with the fund.
    </p>
  );
}

/** The draft will as a paper preview (HEL-161 "plan ready"). */
export function DraftPreview({ draft }: { draft: Draft }) {
  return (
    <article className="es-paper" aria-label="Draft will preview">
      <div className="es-paper-band">{draft.label}</div>
      <div className="es-paper-body">
        <h2>{draft.title}</h2>
        <p className="es-paper-meta">Draft under the law of {draft.state}</p>
        {draft.clauses.map((c) => (
          <section key={c.id}>
            <h3>{c.number}. {c.heading}</h3>
            {c.paragraphs.map((p, i) => <p key={i}>{p}</p>)}
          </section>
        ))}
        <h3>Signing</h3>
        <p>{draft.attestation.testatorLine}</p>
        <div className="es-paper-sign">
          <span>Signature of will-maker and date</span>
          <span>Witness 1: signature, full name and address</span>
          <span>Witness 2: signature, full name and address</span>
        </div>
        <div className="es-paper-notes">
          <strong>Notes for review</strong>
          <ul>{draft.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
        </div>
      </div>
    </article>
  );
}

export function downloadUrl(url: string) {
  const a = document.createElement("a");
  a.href = url;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}
