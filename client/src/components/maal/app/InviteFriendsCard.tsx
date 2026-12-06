import { useEffect, useState } from "react";
import { Gift, Copy, Check, Share2 } from "lucide-react";
import { toast } from "sonner";
import { getReferrals, type ReferralSummary } from "@/lib/referrals.functions";
import "@/components/maal/page/page.css";

// "Refer 3 friends, renew for $4.99" — the member's link and progress.
// Reused by the onboarding referral step (onboarding v2, PR 4).
export function InviteFriendsCard() {
  const [data, setData] = useState<ReferralSummary | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    getReferrals().then(setData).catch(() => setData(null));
  }, []);

  if (!data) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(data.link);
      setCopied(true);
      toast.success("Link copied");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy. Select the link and copy it instead.");
    }
  };

  const share = async () => {
    const text = "I'm using HelloMaal to get on top of my money. Here's my invite, so you can skip the waitlist:";
    if (navigator.share) {
      try { await navigator.share({ title: "Join me on HelloMaal", text, url: data.link }); } catch { /* cancelled */ }
    } else {
      await copy();
    }
  };

  const reward =
    data.rewardStatus === "applied"
      ? "Your next renewal is $4.99. Thanks for spreading the word!"
      : data.rewardStatus === "pending"
        ? "You've earned a $4.99 renewal. It's added to your membership when you join."
        : `${data.towardsNext} of ${data.needed} friends have joined.`;

  return (
    <div className="mp mp-card mp-section">
      <div className="mp-invite-head">
        <Gift aria-hidden />
        <h3 className="mp-h3">Refer 3 friends, renew for $4.99</h3>
      </div>
      <p className="mp-text">
        Your link lets friends skip the waitlist. When 3 of them become members, your next yearly renewal is $4.99 instead of $49.99.
      </p>

      <div className="mp-invite-steps" role="img" aria-label={`${data.towardsNext} of ${data.needed} friends joined`}>
        {Array.from({ length: data.needed }).map((_, i) => (
          <span key={i} data-done={i < data.towardsNext} />
        ))}
      </div>
      <p className="mp-usage-label" style={{ margin: 0, fontSize: 14 }}>{reward}</p>

      <div className="mp-invite-row">
        <input
          readOnly
          value={data.link}
          onFocus={(e) => e.currentTarget.select()}
          className="mp-input mp-num"
          aria-label="Your referral link"
        />
        <button type="button" onClick={copy} className="mh-btn-outline">
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />} Copy link
        </button>
        <button type="button" onClick={share} className="mh-btn-ink">
          <Share2 aria-hidden /> Share
        </button>
      </div>
      <p className="mp-hint">
        {data.signedUp} signed up with your link so far. Each link can let in up to 20 people. Rewards count friends who pay, not refunds.
      </p>
    </div>
  );
}
