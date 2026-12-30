import { useEffect } from "react";
import { Link } from "@tanstack/react-router";
import { openAdvisorPopup } from "@/components/maal/ai/api";
import { PublicNav } from "@/components/maal/site/PublicNav";
import { PublicFooter } from "@/components/maal/site/PublicFooter";
import { MaalMark } from "@/components/maal/MaalMark";
import "@/components/maal/site/site.css";

/**
 * "Page not found" (Figma page 11, 54:31). Two places:
 *  - inside the app shell for unknown /app/* routes (signedIn: home is /app and
 *    the second button opens HelloMaal AI);
 *  - as a public page with the site nav and footer for any other unknown
 *    client route (home is /, the second button goes to the contact page).
 * Unknown public URLs loaded straight from the server get the same design
 * from views/not-found.ejs with a real 404 status (lib/app-routes.js).
 */
export function NotFoundPage({ signedIn }: { signedIn: boolean }) {
  useEffect(() => {
    const prev = document.title;
    document.title = "Page not found | HelloMaal";
    return () => { document.title = prev; };
  }, []);
  const body = (
    <main className="hs-er">
      <div className="hs-er-inner">
        <MaalMark size={72} className="hm-mark" />
        <p className="hs-er-code">404</p>
        <h1>Page not found.</h1>
        <p className="hs-er-lead">This page doesn’t exist or has moved. Let’s get you back on track.</p>
        <div className="hs-er-actions">
          {signedIn ? (
            <>
              <Link to="/app" className="hs-btn hs-btn-primary">Go back home</Link>
              <button type="button" className="hs-btn hs-btn-secondary" onClick={() => openAdvisorPopup()}>Ask HelloMaal</button>
            </>
          ) : (
            <>
              <a href="/" className="hs-btn hs-btn-primary">Go back home</a>
              <a href="/contact" className="hs-btn hs-btn-secondary">Contact support</a>
            </>
          )}
        </div>
      </div>
    </main>
  );

  if (signedIn) return <div className="hm-site hs-er-shell">{body}</div>;
  return (
    <div className="hm-site" style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      <PublicNav current="other" solid />
      {body}
      <PublicFooter />
    </div>
  );
}
