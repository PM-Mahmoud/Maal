import { Eye, EyeOff, Pencil, Plus, Trash2 } from "lucide-react";
import type { Company, Grant } from "./api";
import { CompanySelect, PriceFacts } from "./EquityOverview";
import { audCents, count, day, grantType, n, tagStyle } from "./format";

export type PortfolioHandlers = {
  editInfo: () => void;
  addGrant: () => void;
  addCompany: () => void;
  editGrant: (g: Grant) => void;
  removeGrant: (g: Grant) => void;
  toggleNetWorth: (g: Grant) => void;
};

/** Portfolio tab (HEL-153/155/156): company header, grants table, add company. */
export function EquityPortfolio({ companies, company, onSelect, h, busyId }: {
  companies: Company[]; company: Company; onSelect: (id: string) => void; h: PortfolioHandlers; busyId: string | null;
}) {
  return (
    <div className="eq-portfolio">
      {companies.length > 1 && <CompanySelect companies={companies} value={company.id} onChange={onSelect} />}
      <section className="mh-card" aria-labelledby="eq-pf-name">
        <div className="eq-pf-head">
          <h2 className="eq-company-name" id="eq-pf-name">{company.name}</h2>
          <div className="eq-pf-actions">
            <button type="button" className="mh-btn-outline" onClick={h.editInfo}>Edit info</button>
            <button type="button" className="mh-btn-ink eq-btn-icon" onClick={h.addGrant}><Plus aria-hidden />Add grant</button>
          </div>
          <PriceFacts company={company} withEmployment />
        </div>
        <div className="eq-pf-body">
          <h3 className="eq-pf-title">Your grants</h3>
          {company.grants.length === 0 ? (
            <p className="eq-muted">No grants yet. Add one to see your vesting and value.</p>
          ) : (
            <div className="eq-table-wrap">
              <table className="eq-table">
                <thead>
                  <tr>
                    <th scope="col">Grant</th><th scope="col">Quantity</th><th scope="col">Vesting date</th>
                    <th scope="col">Vesting schedule</th><th scope="col">Exercised</th><th scope="col">Exercise price</th>
                    <th scope="col"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {company.grants.map((g) => <GrantRow key={g.id} g={g} h={h} busy={busyId === g.id} />)}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
      <div className="eq-add-company">
        <button type="button" className="mh-btn-outline" onClick={h.addCompany}><Plus aria-hidden />Add company</button>
      </div>
    </div>
  );
}

function GrantRow({ g, h, busy }: { g: Grant; h: PortfolioHandlers; busy: boolean }) {
  const v = g.view;
  const t = grantType(g.grant_type);
  const vestDate = v.nextVestDate ?? v.finalVestDate;
  const shown = g.show_in_net_worth;
  return (
    <tr>
      <td data-label="Grant">
        <span className="eq-grant-ref">{g.grant_ref}</span>
        <span className="eq-tag" style={tagStyle(g.grant_type)}>{t.label}</span>
      </td>
      <td data-label="Quantity"><span><span className="mh-amount">{count(v.quantity)}</span><small><span className="mh-amount">{count(v.vested)}</span> vested</small></span></td>
      <td data-label={v.nextVestDate ? "Next vesting" : "Vesting date"}><span>{day(vestDate)}{v.nextVestDate && <small>next</small>}</span></td>
      <td data-label="Vesting schedule"><span>{v.schedule.title}<small>{v.schedule.detail}</small></span></td>
      <td data-label="Exercised">{g.grant_type === "share" ? "—" : <span className="mh-amount">{count(v.exercised)}</span>}</td>
      <td data-label={g.grant_type === "share" ? "Purchase price" : "Exercise price"}>{audCents(n(g.exercise_price))}</td>
      <td className="eq-row-actions">
        <button type="button" className="eq-iconbtn" aria-pressed={shown} disabled={busy} onClick={() => h.toggleNetWorth(g)}
          aria-label={shown ? `Hide ${g.grant_ref} from net worth` : `Show ${g.grant_ref} in net worth`}
          title={shown ? "Shown in net worth" : "Hidden from net worth"}>
          {shown ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
        </button>
        <button type="button" className="eq-iconbtn" disabled={busy} onClick={() => h.removeGrant(g)} aria-label={`Delete ${g.grant_ref}`} title="Delete grant">
          <Trash2 aria-hidden />
        </button>
        <button type="button" className="eq-iconbtn" disabled={busy} onClick={() => h.editGrant(g)} aria-label={`Edit ${g.grant_ref}`} title="Edit grant">
          <Pencil aria-hidden />
        </button>
      </td>
    </tr>
  );
}
