import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Baby, Check, ChevronDown, Moon, Pencil, Plus, Trash2, UserPlus, Users, X } from "lucide-react";
import { HEIR_GROUPS, HEIRS, percentText } from "../../../../../../shared/faraid.mjs";
import {
  AU_STATES, BEQUEST_LIMIT_BPS, bequestTotal, bpsText, faraidFor, fullName, heirFits, namedHeirs, personById, readiness, recordedHeirs, relativesChanged,
  relLabel, reviewSummary, syncRelatives, uncountedRelatives, WILL_TYPES, type Screen, type Will,
} from "../../../../../../shared/estate-will.mjs";
import { createWill } from "../api";
import { Avatar, Chips, InfoTip, Note, PersonDialog } from "../parts";
import { AllocBar, PaidFirst, PctInput, Sec, StepCard, useTry } from "./common";
import { addPerson, EditPeople } from "./people";
import type { StepProps } from "./WillBuilder";

const HEIR_TIPS: Record<string, string> = {
  spouse: "Only a spouse you’re legally married to under Islamic law. A divorced wife counts while her iddah is still running.",
  children: "Your own children, alive today. Grandchildren through a son count only if no son is alive, in most cases.",
  parents: "Parents alive today. Grandparents count only in place of a parent who has died.",
  siblings: "Brothers and sisters alive today. Most only inherit when you have no son, son’s son or father.",
  distant: "These relatives take the remainder only when no closer male relative does.",
};

// ── 4a Surviving relatives (Islamic) ──────────────────────────────────────
export function Relatives({ will, update, next, back, today }: StepProps) {
  const [tried, setTried] = useState(false);
  const [updated, setUpdated] = useState(false);
  const synced = useRef(false);
  const sex = will.basics.sex;
  const counts = will.islamic.counts;
  const missing = uncountedRelatives(will);
  // Count the Muslim relatives added by name, now and whenever the family has changed since.
  useEffect(() => {
    if (synced.current || (will.islamic.counted && !relativesChanged(will))) return;
    synced.current = true;
    const next = syncRelatives(will);
    const had = recordedHeirs(will).length > 0;
    setUpdated(had && JSON.stringify(recordedHeirs(next)) !== JSON.stringify(recordedHeirs(will)));
    if (had || recordedHeirs(next).length) update(syncRelatives);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const setCount = (k: string, n: number) => update((w) => ({ ...w, islamic: { ...w.islamic, counts: { ...w.islamic.counts, [k]: n } } }));
  const go = () => {
    if (!sex) { setTried(true); return; }
    update((w) => ({ ...w, islamic: { ...syncRelatives(w).islamic, recordedAt: today } }));
    next();
  };
  return (
    <StepCard screen="relatives" title="Who would survive you today?" onBack={back} onNext={go} nextLabel="See the shares"
      lead="Faraid gives fixed shares to certain relatives, so we need to know who is alive. Count only relatives who are Muslim. Update this whenever your family changes.">
      <Chips label="You are" value={sex === "m" ? "m" : sex === "f" ? "f" : ""} onChange={(v) => update((w) => ({ ...w, basics: { ...w.basics, sex: v } }))}
        options={[{ value: "m", label: "A man" }, { value: "f", label: "A woman" }]} error={tried && !sex ? "Choose whether you are a man or a woman." : undefined}
        hint="This decides whether we ask about a husband or wives." />
      {updated && <Note tone="tint" title="We updated your numbers">The people in your will have changed since you last recorded your relatives. Check the numbers below.</Note>}
      {HEIR_GROUPS.map((g) => {
        const heirs = HEIRS.filter((h) => h.group === g.key && heirFits(h, sex));
        const recorded = heirs.reduce((s, h) => s + (counts[h.key] || 0), 0);
        return (
          <Sec key={g.key} title={g.label} count={recorded ? `${recorded} recorded` : "None recorded"} none={!recorded}>
            {g.key === "distant" && <p className="ep-small" style={{ marginTop: -4 }}>These relatives inherit only when no closer male relative does. With a son alive, you can leave these at zero.</p>}
            <div className="ep-counters">
              {heirs.map((h) => {
                const n = counts[h.key] || 0;
                const max = h.key === "wife" ? 4 : h.max;
                return (
                  <div key={h.key} className="ep-counter" data-on={n > 0 || undefined}>
                    <span className="ep-counter-text">
                      <span className="ep-counter-title" id={`ep-h-${h.key}`}>{h.max === 1 ? h.label : h.plural}</span>
                      <span className="ep-counter-sub">{h.hint}</span>
                    </span>
                    <InfoTip label={`About ${h.plural.toLowerCase()}`}>{HEIR_TIPS[g.key]}</InfoTip>
                    <span className="ep-step-ctrl">
                      <button type="button" aria-label={`One fewer: ${h.plural}`} disabled={n <= 0} onClick={() => setCount(h.key, n - 1)}>−</button>
                      <output aria-labelledby={`ep-h-${h.key}`} aria-live="polite">{n}</output>
                      <button type="button" aria-label={`One more: ${h.plural}`} disabled={n >= max} onClick={() => setCount(h.key, n + 1)}>+</button>
                    </span>
                  </div>
                );
              })}
            </div>
            {g.key === "children" && (
              <label className="ep-check">
                <input type="checkbox" checked={will.islamic.expected} onChange={(e) => update((w) => ({ ...w, islamic: { ...w.islamic, expected: e.target.checked } }))} />
                <span className="ep-row" style={{ gap: 8 }}><Baby aria-hidden style={{ width: 16, height: 16 }} />A child is expected. An unborn child counts as an heir.</span>
              </label>
            )}
          </Sec>
        );
      })}
      {missing.length > 0 && (
        <Note tone="warn" title="Check your numbers">You’ve added {missing.map((p) => `${fullName(p)} (${relLabel(p.relationship).toLowerCase()})`).join(", ")}, but the numbers above don’t include them. Add them, unless they aren’t Muslim or have died.</Note>
      )}
      <Note>Relatives not listed here, like aunts, a daughter’s children or a sister’s children, aren’t standard heirs under faraid. You can still leave them a bequest.</Note>
    </StepCard>
  );
}
Relatives.Side = function RelativesSide() {
  return (
    <>
      <section className="mp-card ep-card" aria-labelledby="ep-counts">
        <h2 id="ep-counts" className="ep-h3 ep-row" style={{ gap: 8 }}><Users aria-hidden style={{ width: 18, height: 18 }} />Who counts as an heir</h2>
        <ul className="ep-ticks ep-ticks--lg" style={{ marginTop: 12 }}>
          <li><Check aria-hidden />Relatives who are alive today and Muslim.</li>
          <li><Check aria-hidden />Spouses who are legally married. A divorced wife counts while her iddah is still running.</li>
          <li><Check aria-hidden />A child who is expected when you die.</li>
        </ul>
        <p className="ep-small">Not heirs under faraid</p>
        <ul className="ep-ticks ep-ticks--lg ep-ticks--x" style={{ marginTop: 8 }}>
          <li><X aria-hidden />Adopted children and step-children</li>
          <li><X aria-hidden />Children born outside marriage</li>
          <li><X aria-hidden />Relatives who aren’t Muslim</li>
        </ul>
        <p className="ep-small">They can still receive part of your bequest of up to one third.</p>
      </section>
      <BeforeYouSign />
    </>
  );
};

const BeforeYouSign = () => (
  <section className="mp-card ep-card ep-card--tint" aria-labelledby="ep-before">
    <h2 id="ep-before" className="ep-h3 ep-row" style={{ gap: 8 }}><Moon aria-hidden style={{ width: 18, height: 18 }} />Before you sign</h2>
    <p className="ep-text" style={{ marginTop: 8 }}>Schools of thought differ on some cases. Ask a qualified scholar to review your Islamic will before you sign it.</p>
  </section>
);

// ── 4b Shares (Islamic) ───────────────────────────────────────────────────
export function Shares({ will, next, back, go }: StepProps) {
  const result = useMemo(() => faraidFor(will), [will]);
  const named = useMemo(() => namedHeirs(will, result), [will, result]);
  const [open, setOpen] = useState(true);
  const inheriting = named.filter((n) => n.line.inherits);
  return (
    <StepCard screen="shares" title="Your heirs’ shares" onBack={back} onNext={next} nextLabel="Continue to bequest"
      lead="These are the faraid shares for the relatives you recorded. They apply to what’s left after costs, debts and your bequest.">
      <div className="ep-row" style={{ alignItems: "flex-start" }}>
        <span className="ep-badge ep-badge--quiet">Estimate</span>
        <p className="ep-small">Worked out from the relatives you recorded, following the Hanafi school. A qualified scholar should confirm the shares before you sign.</p>
      </div>
      {relativesChanged(will) && <Note tone="warn" title="Your family has changed">These shares are out of date. Check your relatives again before you create your will.</Note>}
      {named.length === 0 ? (
        <Note tone="warn" title="No heirs recorded">Go back and record your surviving relatives to see their shares.</Note>
      ) : (
        <>
          <AllocBar parts={inheriting.map((n) => Math.round(n.line.perPersonPercent * 100))} free={Math.round(result.unallocatedPercent * 100)} label="Each heir’s share of your estate" />
          <div style={{ overflowX: "auto" }}>
            <table className="ep-shares">
              <thead><tr><th scope="col">Heir</th><th scope="col" className="why">Why</th><th scope="col" className="num">Share</th><th scope="col" className="num">Of estate</th></tr></thead>
              <tbody>
                {named.map((n) => (
                  <tr key={n.key} data-off={!n.line.inherits || undefined}>
                    <td className="who"><strong>{n.name}</strong><small>{n.person ? relLabel(n.person.relationship) : n.line.label}</small></td>
                    <td className="why">{n.line.reason}</td>
                    <td className="num">{n.line.inherits ? n.line.display : "—"}</td>
                    <td className="num">{percentText(n.line.perPersonPercent)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {result.unallocatedPercent > 0.001 && (
            <Note tone="warn" title={`${percentText(result.unallocatedPercent)} has no heir under faraid`}>With no one to take it, scholars differ on where it goes. Ask a scholar, and consider a bequest.</Note>
          )}
        </>
      )}
      {(result.notes.length > 0 || result.scholarNotes.length > 0) && (
        <div className="ep-explain">
          <button type="button" className="ep-explain-head" aria-expanded={open} onClick={() => setOpen(!open)}>How it’s worked out<ChevronDown aria-hidden /></button>
          {open && (
            <ul className="ep-ticks">
              {[...result.notes, ...result.scholarNotes].map((t) => <li key={t}><Check aria-hidden />{t}</li>)}
            </ul>
          )}
        </div>
      )}
      <button type="button" className="ep-link" style={{ alignSelf: "flex-start" }} onClick={() => go("relatives")}><Pencil aria-hidden />Change your relatives</button>
    </StepCard>
  );
}
Shares.Side = () => <PaidFirst />;

// ── 4c Bequest (Islamic) ──────────────────────────────────────────────────
export function Bequest({ will, update, next, back, today }: StepProps) {
  const { tried, errors, go } = useTry(will, "bequest", today, next);
  const [adding, setAdding] = useState(false);
  const result = useMemo(() => faraidFor(will), [will]);
  const heirIds = new Set(namedHeirs(will, result).filter((n) => n.person && n.line.inherits).map((n) => n.person!.id));
  const used = bequestTotal(will);
  const over = used > BEQUEST_LIMIT_BPS;
  const list = will.islamic.bequests;
  const setList = (bequests: Will["islamic"]["bequests"]) => update((w) => ({ ...w, islamic: { ...w.islamic, bequests } }));
  const candidates = will.people.filter((p) => !list.some((q) => q.personId === p.id) && !heirIds.has(p.id));
  const heirsInList = list.filter((q) => heirIds.has(q.personId)).map((q) => personById(will, q.personId)?.firstName).filter(Boolean);
  return (
    <StepCard screen="bequest" title="Your bequest" onBack={back} onNext={go}
      lead="You can leave up to one third of your estate to people who don’t inherit a fixed share, or to charity. It’s paid before the fixed shares. This step is optional.">
      <Sec title="Bequest" count={`${bpsText(used)} of ${bpsText(BEQUEST_LIMIT_BPS)}`} none={!used}>
        <AllocBar parts={list.map((q) => q.bps)} room={Math.max(0, BEQUEST_LIMIT_BPS - used)} free={TOTAL_REST - Math.max(used, BEQUEST_LIMIT_BPS)} label={`${bpsText(used)} used of a ${bpsText(BEQUEST_LIMIT_BPS)} limit`} />
        <p className={over ? "ep-err" : "ep-small"}>
          {over ? "Your bequest can’t be more than one third of your estate. Lower a share to continue." : `${bpsText(Math.max(0, BEQUEST_LIMIT_BPS - used))} still available. The rest goes to your heirs as fixed shares.`}
        </p>
        <ul className="ep-list">
          {list.map((q) => {
            const p = personById(will, q.personId);
            if (!p) return null;
            return (
              <li key={q.personId} className="ep-item">
                <Avatar p={p} />
                <span className="ep-item-text"><span className="ep-item-title">{fullName(p)}</span><span className="ep-item-sub">{relLabel(p.relationship)}</span></span>
                <span className="ep-item-end">
                  <PctInput label={`Bequest for ${fullName(p)}`} bps={q.bps} onChange={(b) => setList(list.map((x) => (x.personId === q.personId ? { ...x, bps: b } : x)))} />
                  <button type="button" className="ep-iconbtn" aria-label={`Remove ${fullName(p)}`} onClick={() => setList(list.filter((x) => x.personId !== q.personId))}><Trash2 aria-hidden /></button>
                </span>
              </li>
            );
          })}
        </ul>
        {candidates.length > 0 && (
          <div className="ep-chips">
            {candidates.slice(0, 6).map((p) => (
              <button key={p.id} type="button" className="ep-chip" onClick={() => setList([...list, { personId: p.id, bps: Math.min(1000, Math.max(0, BEQUEST_LIMIT_BPS - used)) }])}><Plus aria-hidden style={{ width: 14, height: 14 }} />{fullName(p)}</button>
            ))}
          </div>
        )}
        <button type="button" className="ep-link" style={{ alignSelf: "flex-start" }} onClick={() => setAdding(true)}><UserPlus aria-hidden />Add a bequest</button>
        {tried && !over && errors.bequest && <p className="ep-err">{errors.bequest}</p>}
      </Sec>
      {heirsInList.length > 0 && (
        <Note tone="warn" title="A bequest to an heir">{heirsInList.join(" and ")} already inherit a fixed share. A bequest to an heir only takes effect if your other heirs agree after you die.</Note>
      )}
      <Note title="Not for heirs">People who inherit a fixed share can’t also receive a bequest, unless your other heirs agree.</Note>
      <Note title="A way to include others">Use it for relatives who aren’t heirs, like a stepchild, a daughter’s children or relatives who aren’t Muslim, or for charity.</Note>
      <EditPeople will={will} update={update} charities />
      <PersonDialog open={adding} onOpenChange={setAdding} islamic defaultRel="charity"
        onSave={(p) => update((w) => ({ ...addPerson(w, p), islamic: { ...w.islamic, bequests: [...w.islamic.bequests, { personId: p.id, bps: Math.min(1000, Math.max(0, BEQUEST_LIMIT_BPS - used)) }] } }))} />
    </StepCard>
  );
}
const TOTAL_REST = 10000;
Bequest.Side = () => <PaidFirst />;

// ── 6 Review ──────────────────────────────────────────────────────────────
const LABELS: Record<string, string> = { basics: "Basics", executors: "Executors", assets: "Assets", inherits: "Who inherits", relatives: "Who inherits", shares: "Who inherits", bequest: "Who inherits", instructions: "Special instructions", review: "Review" };
export function Review({ will, update, back, go, today, flush }: StepProps) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tried, setTried] = useState(false);
  const s = reviewSummary(will, today);
  const problems = readiness(will, today);
  const islamic = will.willType === "islamic";
  const rows: { key: string; title: string; text: string; edit: Screen }[] = [
    { key: "basics", title: "About you", text: s.basics, edit: "basics" },
    { key: "executors", title: "Executors", text: s.executors, edit: "executors" },
    { key: "assets", title: "Assets", text: s.assets, edit: "assets" },
    { key: "inherits", title: "Who inherits", text: s.inherits, edit: islamic ? "relatives" : "inherits" },
    { key: "instructions", title: "Special instructions", text: s.instructions, edit: "instructions" },
  ];
  const blocking = Object.entries(problems).filter(([k]) => k !== "review");
  const create = async () => {
    setTried(true);
    if (Object.keys(problems).length) return;
    setBusy(true); setError("");
    try {
      if (!(await flush())) { setError("We couldn’t save your latest answers, so your will wasn’t created. Check your connection and try again."); setBusy(false); return; }
      await createWill();
      void navigate({ to: "/app/services/estate-planning", search: { tab: "overview" } });
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return (
    <StepCard screen="review" title="Check your will" onBack={back} onNext={create} nextLabel={busy ? "Creating…" : "Create my will"} nextDisabled={busy}
      lead="Make sure everything is right. You can change any step now, or later and create your will again.">
      {rows.map((r) => {
        const bad = r.key === "inherits" ? (problems.inherits || problems.relatives || problems.shares || problems.bequest) : problems[r.key as Screen];
        return (
          <div key={r.key} className="ep-review">
            <span className="ep-item-text">
              <span className="ep-item-title">{r.title}</span>
              <span className="ep-text">{r.text}</span>
              {tried && bad && <span className="ep-err">{Object.values(bad)[0]}</span>}
            </span>
            <button type="button" className="ep-link" onClick={() => go(r.edit)} aria-label={`Edit ${r.title}`}>Edit</button>
          </div>
        );
      })}
      <Note tone="tint" title="Next: sign it">Once you create your will, print it and sign it in front of two adult witnesses. It isn’t valid until it’s signed.</Note>
      {islamic && (
        <label className="ep-check">
          <input type="checkbox" checked={will.acknowledged} onChange={(e) => update((w) => ({ ...w, acknowledged: e.target.checked }))} />
          <span>I understand the shares are an estimate following the Hanafi school, and I’ll ask a qualified scholar to review my Islamic will before I sign it.</span>
        </label>
      )}
      {tried && problems.review?.acknowledged && <p className="ep-err">{problems.review.acknowledged}</p>}
      {tried && blocking.length > 0 && <p className="ep-err" role="alert">Some steps still need answers: {blocking.map(([k]) => LABELS[k]).filter((v, i, a) => a.indexOf(v) === i).join(", ")}.</p>}
      {error && <p className="ep-err" role="alert">{error}</p>}
      <p className="ep-fine">HelloMaal prepares your will from your answers. HelloMaal isn’t a law firm and doesn’t give legal advice. Have a lawyer check it suits your situation before you sign.</p>
    </StepCard>
  );
}
Review.Side = function ReviewSide({ will }: StepProps) {
  const heirs = will.willType === "islamic" ? namedHeirs(will).filter((n) => n.line.inherits) : [];
  return (
    <section className="mp-card ep-card" aria-labelledby="ep-prev">
      <div className="ep-row ep-row--between">
        <h2 id="ep-prev" className="ep-h3">Preview</h2>
        <span className="ep-badge ep-badge--quiet">Not created yet</span>
      </div>
      <div className="ep-preview" style={{ marginTop: 12 }}>
        <h4>Last Will and Testament</h4>
        <p className="ep-preview-of">of {will.basics.legalName || "your full name"}</p>
        <p>I, {will.basics.legalName || "…"}, of {AU_STATES[will.basics.state] || "…"}, revoke all earlier wills and make this my last will.</p>
        <p>I appoint {fullName(personById(will, will.executors.executor)) || "…"} as my executor{will.executors.backup ? `, and ${fullName(personById(will, will.executors.backup))} if they can’t act` : ""}.</p>
        {heirs.length > 0 && <p>My estate is to be shared under Islamic law (faraid){bequestTotal(will) ? `, after a bequest of ${bpsText(bequestTotal(will))}` : ""}.</p>}
      </div>
      <p className="ep-small" style={{ marginTop: 12 }}>{WILL_TYPES[will.willType].name}. You’ll get the full PDF once you create your will.</p>
    </section>
  );
};
