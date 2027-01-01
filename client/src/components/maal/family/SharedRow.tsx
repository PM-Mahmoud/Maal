// One account someone shared: name, whose it is, balance. Nothing more is sent to this screen.
import { ChartLine, HandCoins, House, Landmark, Package, Sprout } from "lucide-react";
import { InstitutionLogo } from "@/components/maal/InstitutionLogo";
import { aud } from "../home/format";
import { firstNameOf, type SharedAccount } from "./api";
import "./family.css";

const ICON = { cash: Landmark, super: Sprout, investment: ChartLine, property: House, other: Package, debt: HandCoins } as const;

export function SharedRow({ account: a, whose = false }: { account: SharedAccount; whose?: boolean }) {
  const Icon = ICON[a.kind] ?? Landmark;
  const owner = a.people.length > 1 ? "Joint" : whose ? (a.people[0].you ? "You" : firstNameOf(a.people[0].name, "Partner")) : null;
  const sub = [owner, a.institution !== a.name ? a.institution : null].filter(Boolean).join(" · ");
  return (
    <div className="fm-row">
      {a.institution && a.kind === "cash" ? <InstitutionLogo name={a.institution} size={32} /> : <span className="fm-tile" aria-hidden><Icon /></span>}
      <span className="fm-name"><span>{a.name}</span>{sub && <small>{sub}</small>}</span>
      <span className="fm-amount mh-amount" data-neg={a.balance < 0 || undefined}>{a.balance < 0 ? "−" : ""}{aud(Math.abs(a.balance))}</span>
    </div>
  );
}
