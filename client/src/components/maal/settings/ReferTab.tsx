// Settings → Refer friends (Figma 124:31 desktop, 554:158630 mobile).
// Real data from GET /api/v1/referrals (lib/referrals.js rules): friends get
// the 14-day trial; three paying members earn a reward on the next renewal.
import { useEffect, useState } from "react";
import { PanelLayout, PanelSection } from "@/components/maal/app/SidePanel";
import { Check, Copy, Gift, Mail, Send, Share2, Smartphone, UserPlus, Users } from "lucide-react";
import { toast } from "sonner";
import { getReferrals, type ReferralSummary } from "@/lib/referrals.functions";
import { Card, LoadError } from "./ui";

const SHARE_TEXT = "I’m using HelloMaal to see what I own and owe in one place. Here’s my invite:";

export function ReferTab() {
  const [data, setData] = useState<ReferralSummary | null>(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);

  async function load() {
    setFailed(false);
    const d = await getReferrals();
    if (d) setData(d);
    else setFailed(true);
  }
  useEffect(() => { void load(); }, []);

  if (failed) return <LoadError message="Couldn’t load your invite link." onRetry={load} />;
  if (!data) {
    return <div className="st-body" style={{ marginTop: 0 }} aria-busy="true" aria-label="Loading your invite"><div className="st-skel" style={{ minHeight: 264 }} /></div>;
  }

  const link = data.link;
  const message = `${SHARE_TEXT} ${link}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      toast.success("Invite link copied.");
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn’t copy. Press and hold the link to copy it instead.");
    }
  };
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const share = async () => {
    if (!canShare) return copy();
    try { await navigator.share({ title: "Join me on HelloMaal", text: SHARE_TEXT, url: link }); } catch { /* cancelled */ }
  };

  const steps = data.needed;
  const progress = Math.min(data.towardsNext, steps);
  const status = data.rewardStatus === "applied"
    ? "Your reward is applied to your next renewal."
    : data.rewardStatus === "pending"
      ? "You’ve earned a reward. It’s applied when your membership renews."
      : `${progress} of ${steps} friends have become members`;

  return (
    <div className="st-body" style={{ marginTop: 0 }}>
      <PanelLayout label="Invite friends" panel={(
        <>
          <PanelSection id="refer.invite" title="Invite friends" short="Invite" icon={Send} open>
            <div className="st-rows">
              <a className="st-row" href={`sms:?&body=${encodeURIComponent(message)}`}><Smartphone aria-hidden />Send a text message</a>
              <a className="st-row" href={`mailto:?subject=${encodeURIComponent("Join me on HelloMaal")}&body=${encodeURIComponent(message)}`}>
                <Mail aria-hidden />Send an email
              </a>
              {canShare && <button type="button" className="st-row" onClick={() => void share()}><Share2 aria-hidden />Share</button>}
              <button type="button" className="st-row" onClick={() => void copy()}>
                {copied ? <Check aria-hidden /> : <Copy aria-hidden />}{copied ? "Link copied" : "Copy invite link"}
              </button>
            </div>
          </PanelSection>
          <PanelSection id="refer.count" title="Your referrals" short="Referrals" icon={Users} figure={data.signedUp} privateFigure={false} open>
            <div className="st-stats">
              <div className="st-stat"><span>Signed up</span><b>{data.signedUp}</b></div>
              <div className="st-stat"><span>Became members</span><b>{data.paid}</b></div>
            </div>
          </PanelSection>
        </>
      )}>
      <section className="st-forest st-refer-hero" aria-labelledby="st-refer-title">
        <span className="st-pill">Members’ reward</span>
        <h2 id="st-refer-title">Share HelloMaal, earn a reward</h2>
        <p>Friends get a 14-day free trial. When three of them become members, you get a reward on your next renewal.</p>
        <button type="button" className="st-btn st-forest-btn" onClick={() => void share()}>Invite friends</button>
      </section>

        <Card label="Reward progress" labelId="st-reward">
          <ol className="st-steps" aria-label={`${progress} of ${steps} friends have become members`} style={{ listStyle: "none", padding: 0 }}>
            {Array.from({ length: steps }).map((_, i) => {
              const last = i === steps - 1;
              const done = last ? !!data.rewardStatus || progress >= steps : i < progress;
              return (
                <li key={i} style={{ display: "contents" }}>
                  {i > 0 && <span className="st-connector" data-done={i <= progress} aria-hidden />}
                  <span className="st-step" data-done={done}>
                    <span className="st-step-tile">{last ? <Gift aria-hidden /> : <UserPlus aria-hidden />}</span>
                    {last ? "Reward" : `Friend ${i + 1}`}
                  </span>
                </li>
              );
            })}
          </ol>
          <p className="st-status" role="status">{status}</p>
        </Card>

      </PanelLayout>

      <p className="st-terms"><a href={data.termsUrl ?? "/terms"}>Referral terms</a></p>
    </div>
  );
}
