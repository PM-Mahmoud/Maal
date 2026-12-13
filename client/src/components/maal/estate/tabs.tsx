import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Download, FileText, Mail, Pencil, Phone, Plus, RefreshCw, Upload } from "lucide-react";
import { toast } from "sonner";
import { aud, bpsToPercent, estateApi, initials, WIZARD_PATH, type ActiveEstate, type EstateDocument, type Person, type WizardStep } from "./api";
import { AssetBar, AssetRows, DraftBand, SuperNote, downloadUrl, useSetEstate } from "./shared";
import { StatusCard } from "./StatusCard";
import { ContactDialog, SignedUploadDialog } from "./dialogs";

const REL: Record<string, string> = { single: "Single", married: "Married", de_facto: "De facto" };

// ─── Overview ──────────────────────────────────────────────────────────────

const FAQS = [
  { q: "How do I change my plan after I've started?", a: "Open the Summary tab and choose Edit on any section. If your draft is already with our will provider, they'll see your changes when you send it again." },
  { q: "Is the draft will legally valid?", a: "No. The draft is a starting point. It becomes your will only after our licensed will provider has reviewed it and you have signed the final version in front of two adult witnesses." },
  { q: "Who can be a witness?", a: "Any adult who is not a beneficiary or the partner of a beneficiary. Both witnesses must watch you sign, and each other sign, at the same time." },
  { q: "Do I need a Justice of the Peace?", a: "Not to sign your will. A JP can certify copies of it later, for example for your executor." },
  { q: "What about my super?", a: "Super is not covered by a will. Your fund pays it, usually under a binding death benefit nomination you make with the fund. Ask your fund about nominations." },
  { q: "Where should I keep the original?", a: "Somewhere safe and dry, such as a fireproof box or with a solicitor, and tell your executor where it is. Upload a copy to HelloMaal so it's stored in your Vault." },
];

function FaqCarousel() {
  const row = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<number | null>(null);
  const scroll = (dir: number) => row.current?.scrollBy({ left: dir * 300, behavior: "smooth" });
  return (
    <section className="es-card" aria-labelledby="es-faq-title">
      <div className="es-card-head"><p className="es-label" id="es-faq-title">FAQ</p></div>
      <div className="es-card-body">
        <div className="es-faq" ref={row}>
          {FAQS.map((f, i) => (
            <article key={f.q} className="es-faq-card">
              <p><strong style={{ fontWeight: 500 }}>{f.q}</strong></p>
              {open === i && <p className="es-small es-muted">{f.a}</p>}
              <button type="button" className="es-link" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
                {open === i ? "Show less" : "Read more"}
              </button>
            </article>
          ))}
        </div>
        <div className="es-faq-nav">
          <button type="button" className="es-icon-btn" aria-label="Previous questions" onClick={() => scroll(-1)}><ChevronLeft aria-hidden /></button>
          <button type="button" className="es-icon-btn" aria-label="Next questions" onClick={() => scroll(1)}><ChevronRight aria-hidden /></button>
        </div>
      </div>
    </section>
  );
}

export function OverviewTab({ state }: { state: ActiveEstate }) {
  const draft = state.documents.find((d) => d.key === "draft_will");
  return (
    <>
      <StatusCard state={state} />
      <section className="es-card" aria-labelledby="es-sign-title">
        <div className="es-card-head"><p className="es-label">Your estate plan</p></div>
        <div className="es-card-body">
          <h2 id="es-sign-title" className="es-h2">Sign and witness your will</h2>
          <p className="es-p es-muted">Once our will provider marks your will ready to sign, you'll need two adult witnesses with you at the same time.</p>
          <div className="es-tiles">
            <div className="es-tile">
              <span className="es-tile-icon"><Download aria-hidden /></span>
              <p className="es-h3">Download your documents</p>
              <p className="es-small es-muted">Your draft will and a signing and witnessing guide.</p>
              <span className="es-tile-spacer" />
              <button type="button" className="es-btn es-btn-block" disabled={!draft?.available}
                onClick={() => draft?.available && downloadUrl(estateApi.documentUrl("draft_will"))}>
                {draft?.available ? "Download draft will" : "Available once your draft is ready"}
              </button>
            </div>
            <div className="es-tile">
              <span className="es-tile-icon"><Pencil aria-hidden /></span>
              <p className="es-h3">Find your witnesses</p>
              <p className="es-small es-muted">Two adults who are not beneficiaries or their partners. A Justice of the Peace isn't needed to sign, but can certify copies later.</p>
              <span className="es-tile-spacer" />
              <Link className="es-btn es-btn-outline es-btn-block" to="/app/services/estate-planning" search={{ tab: "documents" }}>See signing guide</Link>
            </div>
          </div>
        </div>
      </section>
      <FaqCarousel />
    </>
  );
}

// ─── Summary (HEL-166) ─────────────────────────────────────────────────────

function Section({ label, edit, children }: { label: string; edit?: WizardStep; children: React.ReactNode }) {
  return (
    <section className="es-card">
      <div className="es-card-head">
        <p className="es-label">{label}</p>
        {edit && <span className="es-actions"><Link className="es-btn es-btn-outline es-btn-sm" to={WIZARD_PATH} search={{ step: edit }}>Edit</Link></span>}
      </div>
      <div className="es-card-body">{children}</div>
    </section>
  );
}

const names = (people: Person[], pick: (p: Person) => boolean) => people.filter(pick).map((p) => p.name).join(", ") || "None";

export function SummaryTab({ state }: { state: ActiveEstate }) {
  const p = state.plan;
  const tier = state.tiers.find((t) => t.key === p.plan_tier);
  const bens = state.people.filter((x) => x.is_beneficiary);
  return (
    <>
      <section className="es-card">
        <div className="es-card-head">
          <p className="es-label">Your plan</p>
          <span className="es-actions"><Link className="es-btn es-btn-outline es-btn-sm" to={WIZARD_PATH} search={{ step: "choose" }}>Change plan</Link></span>
        </div>
        <div className="es-card-body">
          <p className="es-h3">{tier?.name}</p>
          <p className="es-small es-muted" style={{ marginTop: 4 }}>{tier?.blurb}</p>
        </div>
      </section>

      <section className="es-card">
        <div className="es-card-head">
          <p className="es-label">Assets</p>
          <span className="es-actions">
            <Link className="es-btn es-btn-outline es-btn-sm" to={WIZARD_PATH} search={{ step: "assets" }}>Edit</Link>
            <Link className="es-btn es-btn-outline es-btn-sm" to="/app/assets" search={{ add: "asset" }}><Plus aria-hidden /> Add asset</Link>
          </span>
        </div>
        <div className="es-card-body">
          <div className="es-total"><span className="es-muted es-small">Estimated value (before debts)</span><strong>{aud(state.assets.totals.selected)}</strong></div>
          <AssetBar assets={state.assets} />
          {state.assets.items.length ? <AssetRows items={state.assets.items} onlyIncluded /> : <p className="es-p es-muted">No accounts or assets yet. Add them in Assets and they'll appear here.</p>}
          <SuperNote />
        </div>
      </section>

      <Section label="Basic info" edit="basic-review">
        <dl className="es-kv">
          <div><dt>Full legal name</dt><dd>{p.legal_name || "Not added"}</dd></div>
          <div><dt>Preferred name</dt><dd>{p.preferred_name || "Not added"}</dd></div>
          <div><dt>Phone number</dt><dd>{p.phoneDisplay || "Not added"}</dd></div>
          <div><dt>Date of birth</dt><dd>{p.dobDisplay || "Not added"}</dd></div>
          <div><dt>Relationship</dt><dd>{p.relationship_status ? REL[p.relationship_status] : "Not added"}</dd></div>
          <div><dt>State or territory</dt><dd>{p.state ? state.states[p.state] : "Not added"}</dd></div>
        </dl>
      </Section>

      <Section label="Executors and guardians" edit="executors-review">
        <dl className="es-kv">
          <div><dt>Executors</dt><dd>{names(state.people, (x) => x.is_executor)}</dd></div>
          <div><dt>Backup executors</dt><dd>{names(state.people, (x) => x.is_backup_executor)}</dd></div>
          {p.plan_tier !== "basic" && <div><dt>Guardians for children under 18</dt><dd>{names(state.people, (x) => x.is_guardian)}</dd></div>}
        </dl>
      </Section>

      <Section label="Distributions" edit="distributions-review">
        {bens.length ? (
          <ul className="es-rows">
            {bens.map((b) => (
              <li key={b.id} className="es-row"><span className="es-row-name">{b.name}</span><span className="es-row-value">{p.distribution_mode === "equal" ? "Equally" : `${bpsToPercent(b.share_bps)}%`}</span></li>
            ))}
          </ul>
        ) : <p className="es-p es-muted">No beneficiaries yet.</p>}
      </Section>

      <Section label="Special instructions" edit="instructions-review">
        <dl className="es-kv">
          <div className="es-kv-wide"><dt>Funeral and burial</dt><dd>{(p.instructions_wanted && p.funeral_wishes) || "Not provided"}</dd></div>
          <div className="es-kv-wide"><dt>Other wishes</dt><dd>{(p.instructions_wanted && p.other_wishes) || "Not provided"}</dd></div>
          {p.plan_tier === "trust" && <div><dt>Young beneficiaries receive their share at</dt><dd>{p.trust_age}</dd></div>}
        </dl>
      </Section>
    </>
  );
}

// ─── Community (HEL-167) ───────────────────────────────────────────────────

export function CommunityTab({ state }: { state: ActiveEstate }) {
  const [editing, setEditing] = useState<Person | null>(null);
  const p = state.plan;
  return (
    <section className="es-card">
      <div className="es-card-head"><p className="es-label">Community</p></div>
      <div className="es-card-body">
        <div className="es-people">
          <article className="es-person">
            <div className="es-person-top">
              <span className="es-avatar" aria-hidden>{initials(p.legal_name)}</span>
              <span className="es-person-name">{p.legal_name || "You"}</span>
              <Link className="es-icon-btn" to={WIZARD_PATH} search={{ step: "basic" }} aria-label="Edit your details"><Pencil aria-hidden /></Link>
            </div>
            <p className="es-small es-muted" style={{ margin: 0 }}>Will-maker</p>
            <div className="es-person-contact">
              {p.phoneDisplay ? <span><Phone aria-hidden /> {p.phoneDisplay}</span> : <span>No phone number</span>}
            </div>
          </article>
          {state.people.map((x) => {
            const has = x.email || x.phone;
            return (
              <article key={x.id} className="es-person">
                <div className="es-person-top">
                  <span className="es-avatar" aria-hidden>{initials(x.name)}</span>
                  <span className="es-person-name">{x.name}</span>
                  {has && <button type="button" className="es-icon-btn" aria-label={`Edit contact info for ${x.name}`} onClick={() => setEditing(x)}><Pencil aria-hidden /></button>}
                </div>
                <p className="es-small es-muted" style={{ margin: 0 }}>{x.roleLabel}{x.relationship ? ` · ${x.relationship}` : ""}</p>
                {has ? (
                  <div className="es-person-contact">
                    {x.phoneDisplay && <span><Phone aria-hidden /> {x.phoneDisplay}</span>}
                    {x.email && <span><Mail aria-hidden /> {x.email}</span>}
                  </div>
                ) : (
                  <button type="button" className="es-btn es-btn-outline es-btn-block" onClick={() => setEditing(x)}><Plus aria-hidden /> Add contact info</button>
                )}
              </article>
            );
          })}
        </div>
        {!state.people.length && <p className="es-p es-muted">People you name as executors, guardians or beneficiaries appear here.</p>}
      </div>
      <ContactDialog person={editing} onClose={() => setEditing(null)} />
    </section>
  );
}

// ─── Documents (HEL-160, HEL-168) ──────────────────────────────────────────

function DocRow({ doc, pill, extra }: { doc: EstateDocument; pill?: React.ReactNode; extra?: React.ReactNode }) {
  return (
    <div className="es-doc">
      <span className="es-doc-icon"><FileText aria-hidden /></span>
      <span className="es-doc-name">{doc.filename || doc.title}{doc.key === "draft_will" && <small>Not valid until reviewed and signed with two witnesses</small>}</span>
      <span className="es-doc-side">
        {pill}
        {extra}
        {doc.available && (
          <button type="button" className="es-icon-btn" aria-label={`Download ${doc.title}`} onClick={() => downloadUrl(estateApi.documentUrl(doc.key))}><Download aria-hidden /></button>
        )}
      </span>
    </div>
  );
}

export function DocumentsTab({ state }: { state: ActiveEstate }) {
  const setEstate = useSetEstate();
  const [generating, setGenerating] = useState(false);
  const [uploading, setUploading] = useState(false);
  const doc = (k: EstateDocument["key"]) => state.documents.find((d) => d.key === k)!;
  const signed = doc("signed_will");
  const generated = state.documents.filter((d) => d.key !== "signed_will" && d.available);

  async function regenerate() {
    setGenerating(true);
    try {
      setEstate(await estateApi.generate());
      toast.success("Documents updated");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't update your documents.");
    } finally {
      setGenerating(false);
    }
  }

  function downloadAll() {
    const keys = state.documents.filter((d) => d.available).map((d) => d.key);
    keys.forEach((k, i) => setTimeout(() => downloadUrl(estateApi.documentUrl(k)), i * 400));
  }

  return (
    <>
      <StatusCard state={state} compact />
      {state.pendingChanges && !generating && (
        <section className="es-card">
          <div className="es-card-body">
            <p className="es-h3"><RefreshCw aria-hidden style={{ width: 14, height: 14, verticalAlign: -2, marginRight: 6 }} />Pending changes to your estate plan</p>
            <p className="es-small es-muted">You've changed your answers since your documents were made. Update them so your draft matches.</p>
            <div className="es-actions"><button type="button" className="es-btn" onClick={regenerate}>Update documents</button></div>
          </div>
        </section>
      )}
      <section className="es-card">
        <div className="es-card-head">
          <p className="es-label">Documents</p>
          {state.documents.some((d) => d.available) && (
            <span className="es-actions"><button type="button" className="es-btn es-btn-outline es-btn-sm" onClick={downloadAll}><Download aria-hidden /> Download all</button></span>
          )}
        </div>
        <div className="es-card-body">
          {generating ? (
            <div className="es-generating" role="status">
              <span className="es-spin" aria-hidden />
              <p className="es-h3">Your documents are being generated</p>
              <p className="es-small es-muted">This usually takes a few seconds.</p>
            </div>
          ) : (
            <>
              <div>
                <p className="es-label" style={{ marginBottom: 6 }}>Signed will</p>
                <p className="es-hint">Signed copies are stored in your <Link to="/app/vault" className="es-link">Vault</Link>.</p>
                <DocRow doc={signed}
                  pill={signed.available ? <span className="es-pill" data-tone="good">Signed</span> : <span className="es-pill" data-tone="warn">Not signed</span>}
                  extra={<button type="button" className="es-btn es-btn-outline es-btn-sm" onClick={() => setUploading(true)}><Upload aria-hidden /> {signed.available ? "Replace" : "Upload signed copy"}</button>} />
                {signed.signedOn && <p className="es-hint">Signed on {signed.signedOn.split("-").reverse().join("/")}</p>}
              </div>
              <div>
                <p className="es-label" style={{ marginBottom: 6 }}>Estate plan documents</p>
                {generated.length ? (
                  <>
                    <DraftBand text={state.draftLabel} />
                    {generated.map((d) => <DocRow key={d.key} doc={d} pill={d.key === "draft_will" ? <span className="es-pill" data-tone="draft">Draft</span> : undefined} />)}
                  </>
                ) : state.draftReady ? (
                  <div className="es-actions"><button type="button" className="es-btn" onClick={regenerate}>Create documents</button></div>
                ) : (
                  <p className="es-p es-muted">Finish your plan and HelloMaal creates your draft will and signing guide here.</p>
                )}
              </div>
              <div>
                <p className="es-label" style={{ marginBottom: 6 }}>How to sign</p>
                <ol className="es-steps">{state.signing.steps.map((t) => <li key={t}>{t}</li>)}</ol>
                <p className="es-hint" style={{ marginTop: 10 }}>{state.signing.stateNote}</p>
              </div>
            </>
          )}
        </div>
      </section>
      <SignedUploadDialog open={uploading} onClose={() => setUploading(false)} />
    </>
  );
}
