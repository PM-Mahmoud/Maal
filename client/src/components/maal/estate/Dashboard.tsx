import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { toast } from "sonner";
import {
  Bell, CalendarDays, CircleCheck, Download, Eye, FileText, Moon, MoreHorizontal, Pencil, ScrollText, Trash2, Umbrella, Upload, Users,
} from "lucide-react";
import { percentText } from "../../../../../shared/faraid.mjs";
import {
  bequestTotal, bpsText, fullName, namedHeirs, partnerOf, personById, recordedHeirs, relLabel, reviewSummary, rolesFor, WILL_TYPES, type Screen,
} from "../../../../../shared/estate-will.mjs";
import { deleteWill, docUrl, markSigned, niceDate, todayIso, uploadSigned, type SavedWill, type WillDoc } from "./api";
import { SuperDialog } from "./dialogs";
import { Avatar, EpDialog, Note, SelectField, TextField } from "./parts";

import { DASH_TABS, type DashTab } from "./search";

export { DASH_TABS, type DashTab };

const BADGE: Record<WillDoc["status"], { label: string; quiet: boolean }> = {
  to_sign: { label: "To sign", quiet: true }, ready: { label: "Ready", quiet: false }, signed: { label: "Signed", quiet: false },
};
const DocBadge = ({ s }: { s: WillDoc["status"] }) => <span className={`ep-badge${BADGE[s].quiet ? " ep-badge--quiet" : ""}`}>{BADGE[s].label}</span>;

type Dialog = null | "signed" | "upload" | "delete" | "super";

/** Will dashboard (Figma 440:2849 and tabs). */
export function EstateDashboard({ will, tab, onChange }: { will: SavedWill; tab: DashTab; onChange: (w: SavedWill | null) => void }) {
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [uploadKey, setUploadKey] = useState("will");
  const edit = (step?: Screen) => void navigate({ to: "/app/services/estate-planning/plan", search: step ? { step } : {} });
  const openUpload = (key: string) => { setUploadKey(key); setDialog("upload"); };
  const shared = { will, edit, openUpload, setDialog };
  return (
    <>
      <nav className="mn-tabs ep-tabs" aria-label="Estate planning">
        {DASH_TABS.map((t) => (
          <Link key={t.key} to="/app/services/estate-planning" search={{ tab: t.key }} className="mn-tab" data-active={tab === t.key} aria-current={tab === t.key ? "page" : undefined}>{t.label}</Link>
        ))}
      </nav>
      {will.changedSinceCreated && (
        <div className="mp-card ep-card ep-banner" role="status">
          <span className="ep-row"><span className="ep-tile ep-tile--tint ep-tile--sm"><Pencil aria-hidden /></span>
            <span className="ep-text" style={{ color: "var(--mh-ink)" }}>You’ve changed your answers since you created your will. Your documents{will.created ? " and this page" : ""} still show the version you created. Create it again to update them, then sign the new one.</span></span>
          <button type="button" className="ep-btn ep-btn--primary" onClick={() => edit("review")}>Review and create</button>
        </div>
      )}
      {tab === "overview" && <OverviewTab {...shared} />}
      {tab === "summary" && <SummaryTab {...shared} />}
      {tab === "people" && <PeopleTab {...shared} />}
      {tab === "documents" && <DocumentsTab {...shared} />}

      <SignedDialog version={will.createdAt} open={dialog === "signed"} onOpenChange={(o) => setDialog(o ? "signed" : null)} onDone={(w) => { onChange(w); setDialog(null); toast.success("Marked as signed. We’ll remind you to review it in a year."); }} />
      <UploadDialog version={will.createdAt} open={dialog === "upload"} onOpenChange={(o) => setDialog(o ? "upload" : null)} docs={will.documents.filter((d) => d.sign)} initial={uploadKey}
        onDone={(w) => { onChange(w); setDialog(null); toast.success("Signed copy saved to your Vault."); }} />
      <DeleteDialog open={dialog === "delete"} onOpenChange={(o) => setDialog(o ? "delete" : null)} onDone={() => { onChange(null); setDialog(null); toast.success("Your will was deleted."); }} />
      <SuperDialog open={dialog === "super"} onOpenChange={(o) => setDialog(o ? "super" : null)} />
    </>
  );
}

type TabProps = { will: SavedWill; edit: (s?: Screen) => void; openUpload: (key: string) => void; setDialog: (d: Dialog) => void };

function OverviewTab({ will, edit, setDialog, openUpload }: TabProps) {
  const w = will.created ?? will.data;
  const executor = personById(w, w.executors.executor);
  const signed = will.status === "signed";
  const islamic = w.willType === "islamic";
  const steps = [
    { t: "Print your will", d: "Print on plain A4 paper. Don’t staple anything to it or remove pages." },
    { t: "Sign in front of two witnesses", d: "Both must be adults and watch you sign at the same time. Sign the bottom of every page." },
    { t: "Have your witnesses sign", d: "They sign in front of you and each other. Witnesses shouldn’t inherit under your will, and nor should their partners." },
    { t: "Store the original safely", d: `Keep it somewhere secure and tell ${executor?.firstName || "your executor"}, your executor, where it is. Upload a scan to your Vault.` },
  ];
  return (
    <div className="ep-grid">
      <div className="ep-main">
        <section className="mp-card ep-card" aria-labelledby="ep-ready">
          <div className="ep-row">
            <span className="ep-tile ep-tile--tint"><ScrollText aria-hidden /></span>
            <span className="ep-badge">{signed ? "Signed" : "Ready to sign"}</span>
          </div>
          <h2 id="ep-ready" className="ep-h1">{signed ? "Your will is signed" : "Your will is ready to sign"}</h2>
          <p className="ep-lead">{signed
            ? `You signed it on ${niceDate(will.signedOn)}. Keep the original safe, and review it once a year or when your life changes.`
            : "It isn’t valid until it’s signed. Follow these steps, then mark it as signed so we can remind you to review it."}</p>
          {!signed && (
            <ol className="ep-signsteps">
              {steps.map((s, i) => (
                <li key={s.t}><span className="ep-step-n" aria-hidden>{i + 1}</span><span><strong>{s.t}</strong>{s.d}</span></li>
              ))}
            </ol>
          )}
          <div className="ep-hero-cta">
            {signed
              ? <button type="button" className="ep-btn ep-btn--primary" onClick={() => openUpload("will")}><Upload aria-hidden />Upload signed copy</button>
              : <button type="button" className="ep-btn ep-btn--primary" onClick={() => setDialog("signed")}>Mark as signed</button>}
            <a className="ep-btn ep-btn--secondary" href={docUrl("will", true)}><Download aria-hidden />Download PDF</a>
          </div>
        </section>

        <section className="mp-card ep-card" aria-labelledby="ep-todo">
          <p id="ep-todo" className="ep-eyebrow ep-eyebrow--muted">Still to do</p>
          <div className="ep-stack" style={{ marginTop: 12 }}>
            <div className="ep-todo">
              <span className="ep-tile ep-tile--sm"><Umbrella aria-hidden /></span>
              <span className="ep-item-text"><span className="ep-item-title">Nominate who receives your super</span>
                <span className="ep-text">Your will doesn’t cover super. Ask your fund about a binding death benefit nomination.</span></span>
              <button type="button" className="ep-link" onClick={() => setDialog("super")}>How it works</button>
            </div>
            {islamic && (
              <div className="ep-todo">
                <span className="ep-tile ep-tile--sm"><Moon aria-hidden /></span>
                <span className="ep-item-text"><span className="ep-item-title">Ask a scholar to review your Islamic will</span>
                  <span className="ep-text">Share your scholar review pack, which lists your relatives and their shares.</span></span>
                <a className="ep-link" href={docUrl("scholar", true)}>Get the pack</a>
              </div>
            )}
            {!signed && (
              <div className="ep-todo">
                <span className="ep-tile ep-tile--sm"><Pencil aria-hidden /></span>
                <span className="ep-item-text"><span className="ep-item-title">Have a lawyer check it</span>
                  <span className="ep-text">HelloMaal isn’t a law firm. A lawyer can check your will suits your situation and your state’s rules.</span></span>
              </div>
            )}
          </div>
        </section>

        <section className="mp-card ep-card" aria-labelledby="ep-uptodate">
          <div className="ep-row ep-row--between ep-row--wrap">
            <h2 id="ep-uptodate" className="ep-h3 ep-row" style={{ gap: 8 }}><CalendarDays aria-hidden style={{ width: 18, height: 18 }} />Keep it up to date</h2>
            {will.nextReview && <span className="ep-small">Next review {niceDate(will.nextReview)}</span>}
          </div>
          <p className="ep-text" style={{ marginTop: 8 }}>Review your will once a year, and straight away if any of these happen:</p>
          <ul className="ep-bells">
            {["You marry, separate or divorce", "A child or grandchild is born", "A relative named in your will dies", "You move to another state or territory", "You buy or sell property"].map((t) => (
              <li key={t}><Bell aria-hidden />{t}</li>
            ))}
          </ul>
        </section>
      </div>
      <aside className="ep-side" aria-label="Your documents">
        <DocsCard will={will} />
        <InheritsCard will={will} />
      </aside>
    </div>
  );
}

function DocsCard({ will }: { will: SavedWill }) {
  return (
    <section className="mp-card ep-card" aria-labelledby="ep-docs">
      <div className="ep-row ep-row--between">
        <h2 id="ep-docs" className="ep-h3">Your documents</h2>
        <Link to="/app/services/estate-planning" search={{ tab: "documents" }} className="ep-link">See all</Link>
      </div>
      <ul className="ep-doclist">
        {will.documents.map((d) => (
          <li key={d.key}><FileText aria-hidden /><span>{d.name}</span><DocBadge s={d.status} /></li>
        ))}
      </ul>
    </section>
  );
}

function InheritsCard({ will }: { will: SavedWill }) {
  const w = will.created ?? will.data;
  if (w.willType === "islamic") {
    const heirs = namedHeirs(w).filter((n) => n.line.inherits);
    const bq = bequestTotal(w);
    return (
      <section className="mp-card ep-card" aria-labelledby="ep-glance-shares">
        <div className="ep-row ep-row--between">
          <h2 id="ep-glance-shares" className="ep-h3">Shares at a glance</h2>
          <span className="ep-badge">Islamic will</span>
        </div>
        <dl className="ep-kv">
          {heirs.map((n) => (
            <div key={n.key}><dt>{n.person ? n.person.firstName : n.name} · {(n.person ? relLabel(n.person.relationship) : n.line.label).toLowerCase()}</dt><dd>{percentText(n.line.perPersonPercent)}</dd></div>
          ))}
        </dl>
        <p className="ep-small" style={{ marginTop: 10 }}>After costs, debts{bq ? ` and a ${bpsText(bq)} bequest` : ""}.</p>
      </section>
    );
  }
  const partner = partnerOf(w);
  const rows = w.inherits.mode === "partner" && partner
    ? [{ k: partner.id, name: fullName(partner), v: "100%" }]
    : w.inherits.shares.map((s) => ({ k: s.personId, name: fullName(personById(w, s.personId)), v: bpsText(s.bps) }));
  return (
    <section className="mp-card ep-card" aria-labelledby="ep-glance-inh">
      <div className="ep-row ep-row--between">
        <h2 id="ep-glance-inh" className="ep-h3">Who inherits</h2>
        <span className="ep-badge">{WILL_TYPES[w.willType].badge}</span>
      </div>
      <dl className="ep-kv">{rows.map((r) => <div key={r.k}><dt>{r.name}</dt><dd>{r.v}</dd></div>)}</dl>
      <p className="ep-small" style={{ marginTop: 10 }}>After costs, debts{w.inherits.gifts.length ? " and gifts" : ""}.</p>
    </section>
  );
}

function SummaryTab({ will, edit }: TabProps) {
  const w = will.created ?? will.data;
  const s = reviewSummary(w, todayIso());
  const islamic = w.willType === "islamic";
  const rows: { title: string; text: string; step: Screen }[] = [
    { title: "About you", text: s.basics, step: "basics" },
    { title: "Executors", text: s.executors, step: "executors" },
    { title: "Assets", text: s.assets, step: "assets" },
    { title: "Who inherits", text: s.inherits, step: islamic ? "relatives" : "inherits" },
    { title: "Special instructions", text: s.instructions, step: "instructions" },
  ];
  return (
    <div className="ep-grid">
      <div className="ep-main">
        <section className="mp-card ep-card" aria-labelledby="ep-sum">
          <div className="ep-row ep-row--between">
            <h2 id="ep-sum" className="ep-h3">Your {WILL_TYPES[w.willType].name.toLowerCase()}</h2>
            <span className="ep-small">Created {niceDate(will.createdAt)}</span>
          </div>
          <div className="ep-stack" style={{ marginTop: 16 }}>
            {rows.map((r) => (
              <div key={r.title} className="ep-review">
                <span className="ep-item-text"><span className="ep-item-title">{r.title}</span><span className="ep-text">{r.text}</span></span>
                <button type="button" className="ep-link" onClick={() => edit(r.step)} aria-label={`Edit ${r.title}`}>Edit</button>
              </div>
            ))}
          </div>
          <p className="ep-small" style={{ marginTop: 14 }}>If you change anything, create your will again and sign the new one.</p>
        </section>
      </div>
      <aside className="ep-side" aria-label="Who inherits"><InheritsCard will={will} /></aside>
    </div>
  );
}

function PeopleTab({ will, edit }: TabProps) {
  const w = will.created ?? will.data;
  const roles = useMemo(() => rolesFor(w, todayIso()), [w]);
  const people = w.people.filter((p) => (roles.get(p.id) || []).length || p.relationship !== "charity");
  const islamic = w.willType === "islamic";
  const recorded = recordedHeirs(w).reduce((s, [, n]) => s + n, 0);
  return (
    <div className="ep-grid">
      <div className="ep-main">
        <section className="mp-card ep-card" aria-labelledby="ep-ppl">
          <div className="ep-row ep-row--between">
            <h2 id="ep-ppl" className="ep-h3">People in your will</h2>
            <button type="button" className="ep-link" onClick={() => edit("executors")}><Pencil aria-hidden />Edit</button>
          </div>
          <ul className="ep-people" style={{ margin: "12px 0 0", padding: 0, listStyle: "none" }}>
            {people.map((p) => (
              <li key={p.id}>
                <Avatar p={p} />
                <span className="ep-item-text"><span className="ep-item-title">{fullName(p)}</span>
                  <span className="ep-item-sub">{relLabel(p.relationship)}{(roles.get(p.id) || []).length ? <span className="ep-mobile-only"> · {(roles.get(p.id) || []).join(", ")}</span> : null}</span></span>
                <span className="ep-roles">{(roles.get(p.id) || []).join(", ") || "Named in your will"}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <aside className="ep-side" aria-label="People help">
        <section className="mp-card ep-card" aria-labelledby="ep-tell">
          <h2 id="ep-tell" className="ep-h3 ep-row" style={{ gap: 8 }}><Users aria-hidden style={{ width: 18, height: 18 }} />Let them know</h2>
          <p className="ep-text" style={{ marginTop: 8 }}>Tell your executor, backup and any guardians that you’ve named them, and where you keep the original will. HelloMaal doesn’t contact them for you.</p>
        </section>
        {islamic && (
          <section className="mp-card ep-card" aria-labelledby="ep-surv">
            <div className="ep-row ep-row--between">
              <h2 id="ep-surv" className="ep-h3">Surviving relatives</h2>
              <button type="button" className="ep-link" onClick={() => edit("relatives")}>Update</button>
            </div>
            <p className="ep-text" style={{ marginTop: 8 }}>{recorded} relative{recorded === 1 ? "" : "s"} recorded{w.islamic.recordedAt ? ` on ${niceDate(w.islamic.recordedAt)}` : ""}. Update this whenever your family changes, then create your will again.</p>
          </section>
        )}
      </aside>
    </div>
  );
}

function DocumentsTab({ will, edit, openUpload, setDialog }: TabProps) {
  const copies = will.documents.filter((d) => d.signedCopy);
  return (
    <div className="ep-grid">
      <div className="ep-main">
        <section className="mp-card ep-card" aria-labelledby="ep-doctab">
          <h2 id="ep-doctab" className="ep-h3">Documents</h2>
          <p className="ep-small" style={{ marginTop: 4 }}>Created {niceDate(will.createdAt)} from your answers.</p>
          <div style={{ marginTop: 12 }}>
            {will.documents.map((d) => (
              <div key={d.key} className="ep-docrow">
                <span className="ep-tile ep-tile--sm"><FileText aria-hidden /></span>
                <span className="ep-item-text"><span className="ep-item-title">{d.name}</span><span className="ep-item-sub">{d.sub}</span></span>
                <span className="ep-date">{niceDate(d.signedCopy?.uploadedAt || will.createdAt)}</span>
                <DocBadge s={d.status} />
                <a className="ep-iconbtn" href={docUrl(d.key, true)} aria-label={`Download ${d.name}`}><Download aria-hidden /></a>
                <Menu.Root>
                  <Menu.Trigger className="ep-iconbtn" aria-label={`More options for ${d.name}`}><MoreHorizontal aria-hidden /></Menu.Trigger>
                  <Menu.Portal>
                    <Menu.Content className="mh ep-menu" align="end" sideOffset={4}>
                      <Menu.Item className="ep-menu-item" onSelect={() => window.open(docUrl(d.key), "_blank", "noopener")}><Eye aria-hidden />View</Menu.Item>
                      <Menu.Item className="ep-menu-item" onSelect={() => { window.location.href = docUrl(d.key, true); }}><Download aria-hidden />Download PDF</Menu.Item>
                      {d.sign && <Menu.Item className="ep-menu-item" onSelect={() => openUpload(d.key)}><Upload aria-hidden />Upload signed copy</Menu.Item>}
                      <Menu.Item className="ep-menu-item" onSelect={() => edit()}><Pencil aria-hidden />Edit in builder</Menu.Item>
                      {d.key === "will" && <Menu.Item className="ep-menu-item" data-danger="" onSelect={() => setDialog("delete")}><Trash2 aria-hidden />Delete will</Menu.Item>}
                    </Menu.Content>
                  </Menu.Portal>
                </Menu.Root>
              </div>
            ))}
          </div>
        </section>
      </div>
      <aside className="ep-side" aria-label="Signed copies">
        <section className="mp-card ep-card" aria-labelledby="ep-copies">
          <h2 id="ep-copies" className="ep-h3">Signed copies</h2>
          <p className="ep-text" style={{ marginTop: 8 }}>{copies.length
            ? `${copies.length} signed cop${copies.length === 1 ? "y" : "ies"} kept in your Vault.`
            : "After you sign, upload a scan or photo. We keep it in your Vault. Keep the original paper copy too: a scan isn’t a valid will on its own."}</p>
          {copies.length > 0 && <ul className="ep-doclist">{copies.map((d) => <li key={d.key}><CircleCheck aria-hidden /><span>{d.name}</span><span className="ep-small">{niceDate(d.signedCopy!.uploadedAt)}</span></li>)}</ul>}
          <div className="ep-row ep-row--wrap" style={{ marginTop: 14 }}>
            <button type="button" className="ep-btn ep-btn--secondary" onClick={() => openUpload("will")}><Upload aria-hidden />Upload signed copy</button>
            {copies.length > 0 && <Link to="/app/vault" className="ep-link">Open Vault</Link>}
          </div>
        </section>
      </aside>
    </div>
  );
}

function SignedDialog({ version, open, onOpenChange, onDone }: { version: string | null; open: boolean; onOpenChange: (o: boolean) => void; onDone: (w: SavedWill) => void }) {
  const [on, setOn] = useState(todayIso());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async () => {
    setBusy(true); setError("");
    try { const r = await markSigned(on, version); onDone(r.will); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <EpDialog open={open} onOpenChange={onOpenChange} icon={CircleCheck} title="Mark as signed"
      footer={<><button type="button" className="ep-btn ep-btn--ghost" onClick={() => onOpenChange(false)}>Cancel</button>
        <button type="button" className="ep-btn ep-btn--primary" onClick={submit} disabled={busy}>{busy ? "Saving…" : "Mark as signed"}</button></>}>
      <p className="ep-text">Only mark it as signed once you and two adult witnesses have signed the printed will, all at the same time.</p>
      <TextField label="Date you signed" type="date" value={on} onChange={setOn} error={error} />
      <Note>We’ll remind you to review it in a year. Upload a scan to your Vault, and keep the original somewhere safe.</Note>
    </EpDialog>
  );
}

function UploadDialog({ version, open, onOpenChange, docs, initial, onDone }: { version: string | null; open: boolean; onOpenChange: (o: boolean) => void; docs: WillDoc[]; initial: string; onDone: (w: SavedWill) => void }) {
  const [key, setKey] = useState(initial);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) { setKey(initial); setFile(null); setError(""); } }, [open, initial]);
  const submit = async () => {
    if (!file) { setError("Choose the file to upload."); return; }
    setBusy(true); setError("");
    try { const r = await uploadSigned(key, file, version); onDone(r.will); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <EpDialog open={open} onOpenChange={onOpenChange} icon={Upload} title="Upload signed copy"
      footer={<><button type="button" className="ep-btn ep-btn--ghost" onClick={() => onOpenChange(false)}>Cancel</button>
        <button type="button" className="ep-btn ep-btn--primary" onClick={submit} disabled={busy}>{busy ? "Uploading…" : "Upload"}</button></>}>
      <SelectField label="Document" value={key} onChange={setKey} options={docs.map((d) => ({ value: d.key, label: d.name }))} />
      <div className="ep-field">
        <span className="ep-label">File</span>
        <input ref={input} type="file" accept="application/pdf,image/jpeg,image/png,image/heic,image/heif,.heic,.heif" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] || null)} />
        <button type="button" className="ep-btn ep-btn--secondary" style={{ alignSelf: "flex-start" }} onClick={() => input.current?.click()}><Upload aria-hidden />{file ? file.name : "Choose a file"}</button>
        <p className={error ? "ep-err" : "ep-small"}>{error || "PDF, JPG, PNG or HEIC, up to 10 MB. Saved to your Vault."}</p>
      </div>
      {key === "will" && <Note>Uploading your signed will also marks it as signed.</Note>}
    </EpDialog>
  );
}

function DeleteDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async () => {
    setBusy(true); setError("");
    try { await deleteWill(); onDone(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <EpDialog open={open} onOpenChange={onOpenChange} icon={Trash2} title="Delete your will?"
      footer={<><button type="button" className="ep-btn ep-btn--ghost" onClick={() => onOpenChange(false)}>Cancel</button>
        <button type="button" className="ep-btn ep-btn--primary" style={{ background: "var(--mh-bad)" }} onClick={submit} disabled={busy}>{busy ? "Deleting…" : "Delete"}</button></>}>
      <p className="ep-text">This deletes your answers and documents from HelloMaal. Signed copies stay in your Vault. A paper will you’ve already signed is still valid until you make a new one or destroy it.</p>
      {error && <p className="ep-err" role="alert">{error}</p>}
    </EpDialog>
  );
}
