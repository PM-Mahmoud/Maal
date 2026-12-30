import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { Drawer } from "@/components/maal/settings/ui";
import { PctPill } from "@/components/maal/invest/ui";
import { displaySymbol } from "@/components/maal/invest/format";
import { isCoin, marketTag, price } from "./api";
import { AssetLogo } from "@/components/maal/AssetLogo";
import { Skel, StarButton } from "./parts";
import { useWatchlist } from "./useWatchlist";
import "@/components/maal/accounts/accounts.css";
import "./market-watch.css";

/** Watchlist drawer (shared Settings drawer: right panel on desktop, sheet on phones). */
export function WatchlistDrawer({ onClose, onAdd }: { onClose: () => void; onAdd: () => void }) {
  const w = useWatchlist();
  const items = w.data?.items ?? [];
  return (
    <Drawer open onOpenChange={(o) => { if (!o) onClose(); }} title="Watchlist"
      footer={<button type="button" className="ac-btn ac-btn--secondary ac-btn--block" onClick={onAdd}><Plus aria-hidden />Add to watchlist</button>}>
      <div className="iv mw">
        {w.isLoading ? (
          <div style={{ display: "grid", gap: 12 }}>{[0, 1, 2].map((i) => <Skel key={i} h={36} />)}</div>
        ) : !items.length ? (
          <p className="iv-muted">Star a share or ETF to follow its price here.</p>
        ) : (
          <ul className="mw-rows">
            {items.map((r) => (
              <li key={r.symbol} className="mw-row">
                <Link to="/app/invest/holding/$symbol" params={{ symbol: r.symbol }} onClick={onClose} className="mw-row-link">
                  <AssetLogo symbol={isCoin(r.symbol) ? displaySymbol(r.symbol) : r.symbol} kind={isCoin(r.symbol) ? "crypto" : "stock"} size={24} />
                  <span className="mw-row-text"><b>{displaySymbol(r.symbol)}</b><span>{[marketTag(r.symbol), r.name].filter(Boolean).join(" · ")}</span></span>
                </Link>
                <span className="mw-row-fig">
                  <span className="mw-row-price">{price(r.price, r.currency)}</span>
                  {r.changePercent != null && <PctPill value={r.changePercent} suffix="today" />}
                </span>
                <StarButton symbol={r.symbol} on busy={w.pending === r.symbol} onToggle={() => w.set(r.symbol, false)} />
              </li>
            ))}
          </ul>
        )}
        {w.error && <p className="st-err" role="alert">{w.error}</p>}
      </div>
    </Drawer>
  );
}
