import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { CircleCheck } from "lucide-react";
import { MaalLogo } from "@/components/maal/MaalLogo";
import { Disclaimer } from "@/components/maal/Disclaimer";
import "@/components/maal/home/home.css";
import "@/components/maal/settings/settings-page.css";

// Account deleted (Figma page 33, 493:4373): shown, logged out, straight
// after Settings › Privacy & Security › Delete account succeeds. The address
// comes from sessionStorage (set just before the redirect); without it the
// page says "your email".
export const Route = createFileRoute("/account-deleted")({
  head: () => ({ meta: [{ title: "Account deleted · HelloMaal" }, { name: "robots", content: "noindex" }] }),
  component: AccountDeleted,
});

function AccountDeleted() {
  const [email, setEmail] = useState<string | null>(null);
  useEffect(() => {
    try { setEmail(sessionStorage.getItem("hm-deleted-email")); } catch { /* storage off */ }
  }, []);
  return (
    <div className="mh st-gone">
      <header className="st-gone-top"><a href="/" aria-label="HelloMaal home"><MaalLogo height={26} /></a></header>
      <main className="st-gone-main">
        <section className="st-card st-gone-card" aria-labelledby="st-gone-title">
          <span className="st-gone-tile"><CircleCheck aria-hidden /></span>
          <h1 id="st-gone-title" className="st-gone-title">Your account has been deleted</h1>
          <p>
            We’ve deleted your HelloMaal account{email ? ` (${email})` : ""} and everything in it, and cancelled any membership. You won’t be charged again.
          </p>
          <a href="/" className="st-btn st-btn--secondary st-btn--lg st-btn--block">Back to hellomaal.com</a>
        </section>
      </main>
      <footer className="st-gone-foot"><Disclaimer variant="inline" /></footer>
    </div>
  );
}
