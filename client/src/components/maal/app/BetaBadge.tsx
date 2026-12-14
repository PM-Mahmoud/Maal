/**
 * The single app-wide Beta badge (Figma Badge / Beta 747:287), beside the logo
 * in the sidebar and the mobile top bar. It stands for the whole app until
 * legal sign-off; features do not carry their own Beta badges (except Zakat).
 */
export function BetaBadge() {
  return <span className="mh-beta" title="HelloMaal is in beta">Beta</span>;
}
