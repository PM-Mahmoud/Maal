import { useState } from "react";
import { Lock, Eye, Landmark, Trash2, Sparkles } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { useTrainingConsent } from "@/components/maal/app/TrainingConsentProvider";
import { SettingsCard } from "../risk/ui";
import "./two-factor.css";

const SECURITY_POINTS = [
  { icon: Landmark, title: "Read-only bank access", body: "Bank connections use Australia's Consumer Data Right. HelloMaal can read your accounts but can't move money or change anything." },
  { icon: Lock, title: "Your bank login stays with your bank", body: "You sign in on your bank's own consent screen. HelloMaal never sees or stores your banking username or password." },
  { icon: Eye, title: "Encrypted and access-controlled", body: "Your data is encrypted in transit and at rest, and only your signed-in session can reach it." },
  { icon: Trash2, title: "You're in control", body: "Disconnect any account or delete your data at any time. Your data is never sold." },
];

export function TrainingPrivacy() {
  const { consent, loading, saving, save } = useTrainingConsent();
  const [error, setError] = useState<string | null>(null);

  async function update(granted: boolean) {
    setError(null);
    if (!await save(granted, "settings")) setError("Couldn't save that change. Please try again.");
  }

  const granted = !!consent?.general.granted;

  return (
    <div className="mst mst-page mst-privacy">
      <SettingsCard kicker="Privacy">
        <div className="mst-privacy-row">
          <div>
            <p className="mst-privacy-title"><Sparkles aria-hidden /> Help improve HelloMaal's AI</p>
            <p className="mst-lede mst-privacy-text">
              Allow HelloMaal to use <strong>de-identified</strong> data from your chats, uploaded files and details you
              enter, plus usage signals, to train, evaluate and improve its AI. HelloMaal works the same either way.
            </p>
          </div>
          {loading ? (
            <span className="mst-privacy-status">Loading…</span>
          ) : consent ? (
            <Switch
              checked={granted}
              disabled={saving}
              onCheckedChange={(v) => update(v)}
              aria-label="Help improve HelloMaal's AI"
              className="mt-1 shrink-0"
            />
          ) : null}
        </div>

        {!loading && !consent && <p className="mst-alert" role="alert">Couldn't load this setting right now.</p>}
        {consent?.general.needsNotice && (
          <p className="mst-result mst-privacy-note">This setting is new. Until you choose, nothing of yours is used.</p>
        )}
        {error && <p className="mst-alert" role="alert">{error}</p>}

        <ul className="mst-privacy-points">
          <li><strong>De-identified first.</strong> Names, emails, account numbers, BSBs and addresses are removed or replaced, and nothing stays linked to your account.</li>
          <li><strong>Only from when you agreed.</strong> Data from before you agreed to the current policy is excluded. Turning this off removes your data from anything built afterwards.</li>
          <li><strong>Bank data is excluded.</strong> Bank data needs separate consent even when it appears in a chat or upload. HelloMaal doesn't ask for that consent today. Chats and files with unclear data origins are excluded.</li>
          <li><strong>Never sold.</strong> Your data isn't sold or used for advertising.</li>
        </ul>
        <a href="/ai-transparency" className="mst-btn mst-btn-text mst-privacy-link">How HelloMaal uses AI</a>
      </SettingsCard>

      <SettingsCard kicker="How HelloMaal protects your data">
        <div className="mst-methods">
          {SECURITY_POINTS.map(({ icon: Icon, title, body }) => (
            <div key={title} className="mst-method">
              <span className="mst-method-icon"><Icon aria-hidden /></span>
              <div className="mst-method-text">
                <strong>{title}</strong>
                <span>{body}</span>
              </div>
            </div>
          ))}
        </div>
        <a href="/security" className="mst-btn mst-btn-text mst-privacy-link">Read our security page</a>
      </SettingsCard>
    </div>
  );
}
