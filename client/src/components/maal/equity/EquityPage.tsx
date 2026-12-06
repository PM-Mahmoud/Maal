import { useCallback, useEffect, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { CircleCheck, X } from "lucide-react";
import { AddEquityDialog, type AddMode } from "./AddEquityDialog";
import { deleteGrant, getEquity, updateGrant, type EquityData, type Grant } from "./api";
import { EditCompanyDialog } from "./EditCompanyDialog";
import { EquityEmpty } from "./EquityEmpty";
import { EquityOverview } from "./EquityOverview";
import { EquityPortfolio } from "./EquityPortfolio";
import "@/components/maal/home/home.css";
import "./equity.css";

type Toast = { title: string; text?: string; error?: boolean };
const KEY = "maal_equity_company";
const readKey = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const writeKey = (id: string) => { try { localStorage.setItem(KEY, id); } catch { /* ignore */ } };

/**
 * Equity (/app/equity Overview, /app/equity/portfolio Portfolio), redesign
 * session 3: HEL-153 (pages), HEL-154 (add), HEL-155 (edit info), HEL-156
 * (show in net worth). Data and maths come from GET /api/v1/equity.
 */
export function EquityPage({ tab }: { tab: "overview" | "portfolio" }) {
  const [data, setData] = useState<EquityData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(() => readKey());
  const [add, setAdd] = useState<AddMode | null>(null);
  const [editInfo, setEditInfo] = useState(false);
  const [confirm, setConfirm] = useState<Grant | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);

  const load = useCallback(async () => {
    try { setData(await getEquity()); setLoadError(null); }
    catch (e) { setLoadError(e instanceof Error ? e.message : "Couldn't load your equity."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  const select = (id: string) => { setSelected(id); writeKey(id); };
  const companies = data?.companies ?? [];
  const company = companies.find((c) => c.id === selected) ?? companies[0] ?? null;

  async function toggleNetWorth(g: Grant) {
    setBusyId(g.id);
    try {
      await updateGrant(g.id, { show_in_net_worth: !g.show_in_net_worth });
      setToast(g.show_in_net_worth
        ? { title: "Equity hidden", text: "This grant is no longer counted in your net worth" }
        : { title: "Nicely done!", text: "Your equity is now displayed in your net worth" });
      await load();
    } catch (e) {
      setToast({ title: e instanceof Error ? e.message : "Couldn't update this grant.", error: true });
    } finally { setBusyId(null); }
  }

  async function removeGrant(g: Grant) {
    setConfirm(null);
    setBusyId(g.id);
    try { await deleteGrant(g.id); setToast({ title: "Grant deleted", text: `${g.grant_ref} has been removed` }); await load(); }
    catch (e) { setToast({ title: e instanceof Error ? e.message : "Couldn't delete this grant.", error: true }); }
    finally { setBusyId(null); }
  }

  let body;
  if (!data && !loadError) body = <div className="eq-loading" aria-busy="true"><div className="mh-skel eq-skel" /><div className="mh-skel eq-skel eq-skel--tall" /></div>;
  else if (!data) body = (
    <div className="mh-card eq-error-card" role="alert">
      <p>{loadError}</p>
      <button type="button" className="mh-btn-outline" onClick={() => void load()}>Try again</button>
    </div>
  );
  else if (!company) body = <EquityEmpty onAdd={() => setAdd({ mode: "new" })} />;
  else if (tab === "overview") body = <EquityOverview companies={companies} company={company} onSelect={select} asOf={data.asOf} />;
  else body = (
    <EquityPortfolio companies={companies} company={company} onSelect={select} busyId={busyId} h={{
      editInfo: () => setEditInfo(true),
      addGrant: () => setAdd({ mode: "grant", company }),
      addCompany: () => setAdd({ mode: "new" }),
      editGrant: (grant) => setAdd({ mode: "edit", company, grant }),
      removeGrant: (grant) => setConfirm(grant),
      toggleNetWorth: (grant) => void toggleNetWorth(grant),
    }} />
  );

  return (
    <div className="mh eq">
      <div className="mh-page eq-page">
        <h1 className="sr-only">{tab === "overview" ? "Equity overview" : "Equity portfolio"}</h1>
        {body}
      </div>

      {add && (
        <AddEquityDialog state={add} onClose={() => setAdd(null)} onSaved={(msg, companyId) => {
          setAdd(null);
          select(companyId);
          setToast({ title: msg, text: msg === "Equity added" ? "Your vesting schedule and value are ready" : undefined });
          void load();
        }} />
      )}
      {editInfo && company && (
        <EditCompanyDialog company={company} onClose={() => setEditInfo(false)} onSaved={(msg) => {
          setEditInfo(false);
          setToast({ title: msg, text: "You've updated the latest share price and market value" });
          void load();
        }} />
      )}
      {confirm && (
        <DialogPrimitive.Root open onOpenChange={(o) => { if (!o) setConfirm(null); }}>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className="eq-scrim" />
            <DialogPrimitive.Content className="mh-shell eq-dialog eq-dialog--sm" aria-describedby="eq-del-text">
              <header className="eq-dialog-head">
                <DialogPrimitive.Title className="eq-eyebrow">Delete grant</DialogPrimitive.Title>
                <DialogPrimitive.Close className="eq-iconbtn" aria-label="Close"><X aria-hidden /></DialogPrimitive.Close>
              </header>
              <div className="eq-form-body"><p id="eq-del-text" className="eq-lead">Delete {confirm.grant_ref}? This removes the grant and its vesting from HelloMaal. It can't be undone.</p></div>
              <footer className="eq-dialog-foot eq-dialog-foot--end">
                <div className="eq-foot-btns">
                  <button type="button" className="mh-btn-outline" onClick={() => setConfirm(null)}>Cancel</button>
                  <button type="button" className="mh-btn-ink eq-btn-danger" onClick={() => void removeGrant(confirm)}>Delete</button>
                </div>
              </footer>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
      )}
      {toast && (
        <div className="mh-shell eq-toast" role="status" aria-live="polite" data-error={toast.error || undefined}>
          <CircleCheck className="eq-toast-icon" aria-hidden />
          <div className="eq-toast-msg"><p className="eq-toast-title">{toast.title}</p>{toast.text && <p className="eq-toast-text">{toast.text}</p>}</div>
          <button type="button" className="eq-iconbtn" aria-label="Dismiss" onClick={() => setToast(null)}><X aria-hidden /></button>
          <span className="eq-toast-bar" aria-hidden />
        </div>
      )}
    </div>
  );
}
