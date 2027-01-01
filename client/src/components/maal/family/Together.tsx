// Home's Mine or Together switch, and what Together shows (HEL-406): only
// accounts both people chose to share, totalled on the server.
import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronRight, User, Users } from "lucide-react";
import { useDockedFigure } from "../app/DockFigure";
import { aud } from "../home/format";
import { firstNameOf, getWealth, type Wealth } from "./api";
import { SharedRow } from "./SharedRow";
import "./family.css";

export function WhoSwitch({ together, onChange }: { together: boolean; onChange: (together: boolean) => void }) {
  return (
    <div className="hp-seg hp-who" role="group" aria-label="Whose money">
      <button type="button" aria-pressed={!together} onClick={() => onChange(false)}><User aria-hidden />Mine</button>
      <button type="button" aria-pressed={together} onClick={() => onChange(true)}><Users aria-hidden />Together</button>
    </div>
  );
}

/** Home's line for someone with an invite waiting. */
export function InviteLine({ from }: { from: string | null }) {
  return (
    <Link to="/app/settings/family" className="fm-invite">
      <Users aria-hidden /><span>{firstNameOf(from, "Someone")} invited you to share</span><ChevronRight aria-hidden />
    </Link>
  );
}

export function TogetherCard({ household, onChange }: { household: { id: string; others: (string | null)[] }; onChange: (together: boolean) => void }) {
  const [wealth, setWealth] = useState<Wealth | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    getWealth(household.id).then((w) => { if (live) setWealth(w); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [household.id, attempt]);

  const net = wealth?.totals.netWorth ?? 0;
  const figure = `${net < 0 ? "−" : ""}${aud(Math.abs(net))}`;
  const empty = wealth?.accounts.length === 0;
  const ref = useRef<HTMLDivElement>(null);
  useDockedFigure(ref, wealth && !empty ? { label: "Shared net worth", value: figure } : null);

  return (
    <section className="mh-card hp-nw fm-together" aria-labelledby="fm-together">
      <div className="mh-card-head"><h2 className="mh-card-label" id="fm-together">Shared net worth</h2></div>
      <div className="mh-card-body">
        <div className="hp-nw-top">
          <div className="hp-stack hp-gap4" ref={ref}>
            {failed ? (
              <p className="hp-change m-0" data-tone="flat">This couldn’t load. <button type="button" className="hp-link hp-link--u" onClick={() => setAttempt((n) => n + 1)}>Try again</button></p>
            ) : !wealth ? <div className="mh-skel" style={{ width: 160, height: 36 }} />
              : empty ? <p className="hp-change m-0" data-tone="flat">Nothing shared yet.</p> : (
                <>
                  <p className="hp-num-xl mh-amount">{figure}</p>
                  <p className="hp-change m-0" data-tone="flat">
                    <span>Assets <span className="mh-amount">{aud(wealth.totals.assets)}</span> · Debt <span className="mh-amount">{aud(wealth.totals.debts)}</span></span>
                  </p>
                </>
              )}
          </div>
          <WhoSwitch together onChange={onChange} />
        </div>
        {wealth && !empty && (
          <ul className="fm-list fm-list--home">
            {[...wealth.accounts].sort((a, b) => b.balance - a.balance).map((a) => <li key={a.shareId}><SharedRow account={a} whose /></li>)}
          </ul>
        )}
        <Link to="/app/settings/family" className="hp-btn fm-choose">Choose what you share</Link>
      </div>
    </section>
  );
}
