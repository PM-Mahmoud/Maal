import { Link } from "@tanstack/react-router";
import { ChevronRight, Users } from "lucide-react";
import { firstNameOf } from "./api";
import "./family.css";

/** The line someone with an invite waiting sees, on Home and on the locked page after a trial. */
export function InviteLine({ from }: { from: string | null }) {
  return (
    <Link to="/app/settings/family" className="fm-invite">
      <Users aria-hidden /><span>{firstNameOf(from, "Someone")} invited you to share</span><ChevronRight aria-hidden />
    </Link>
  );
}
