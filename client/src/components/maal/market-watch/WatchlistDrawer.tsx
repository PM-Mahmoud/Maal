import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Link } from "@tanstack/react-router";
import { Plus, X } from "lucide-react";
import { pct, price } from "./api";
import { PctChip, Skel, StarButton, SymbolLogo } from "./parts";
import { useWatchlist } from "./useWatchlist";
import "@/components/maal/spending/settings/spending-settings.css";

/** Watchlist drawer (HEL-148 screen 3): holding name, price, today's change, filled stars. */
export function WatchlistDrawer({ onClose, onAdd }: { onClose: () => void; onAdd: () => void }) {
  const w = useWatchlist();
  const items = w.data?.items ?? [];
  return (
    <DialogPrimitive.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="ss-scrim" />
        <DialogPrimitive.Content className="mh-shell ss-drawer mw mw-drawer" aria-describedby={undefined}>
          <header className="ss-head">
            <DialogPrimitive.Title className="ss-eyebrow">Watchlist</DialogPrimitive.Title>
            <DialogPrimitive.Close className="ss-iconbtn ss-close" aria-label="Close watchlist"><X aria-hidden /></DialogPrimitive.Close>
          </header>
          <div className="ss-body" style={{ display: "flex", flexDirection: "column", flex: 1, overflowY: "auto" }}>
            {w.isLoading ? (
              <div style={{ display: "grid", gap: 14, padding: 22 }}>{[0, 1, 2].map((i) => <Skel key={i} h={30} />)}</div>
            ) : !items.length ? (
              <p className="mw-drawer-empty">Star a stock or ETF to follow its price here.</p>
            ) : (
              <table className="mw-table">
                <thead>
                  <tr><th scope="col">Holding name</th><th scope="col" className="num">Price</th><th scope="col" className="num">Today</th><th scope="col"><span className="sr-only">Watchlist</span></th></tr>
                </thead>
                <tbody>
                  {items.map((r) => (
                    <tr key={r.symbol}>
                      <td>
                        <Link to="/app/invest/holding/$symbol" params={{ symbol: r.symbol }} onClick={onClose}
                          style={{ display: "flex", alignItems: "center", gap: 12, color: "inherit", textDecoration: "none" }}>
                          <SymbolLogo symbol={r.symbol} logo={r.logo} size="sm" />
                          <span><span className="mw-row-sym">{r.symbol}</span><br /><span className="mw-row-name" style={{ fontSize: 12.5 }}>{r.name}</span></span>
                        </Link>
                      </td>
                      <td className="num">{price(r.price, r.currency)}</td>
                      <td className="num"><PctChip value={r.changePercent} text={pct(r.changePercent, false)} /></td>
                      <td><StarButton symbol={r.symbol} on busy={w.pending === r.symbol} onToggle={() => w.set(r.symbol, false)} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {w.error && <p className="mw-err" role="alert" style={{ margin: 22 }}>{w.error}</p>}
            <div className="mw-drawer-foot">
              <button type="button" className="mh-btn-outline" onClick={onAdd} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <Plus aria-hidden style={{ width: 16, height: 16 }} />Add to watchlist
              </button>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
