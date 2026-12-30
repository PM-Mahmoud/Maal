import { useEffect, useId, useRef, useState, forwardRef, useImperativeHandle } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Search, Sparkles } from "lucide-react";
import { openAdvisorPopup } from "@/components/maal/ai/api";
import { displaySymbol } from "@/components/maal/invest/format";
import { marketTag, mwKeys, searchSymbols } from "./api";

export type SearchHandle = { focus: () => void };

/**
 * "Search for stocks, ETFs or describe what you're looking for". Ticker and
 * company matches open the holding page; anything else can be asked of
 * Ask Maal (education only) as the last option.
 */
export const SearchBox = forwardRef<SearchHandle>(function SearchBox(_props, ref) {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [text, setText] = useState("");
  const [debounced, setDebounced] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  useImperativeHandle(ref, () => ({ focus: () => inputRef.current?.focus() }));

  useEffect(() => {
    const t = setTimeout(() => setDebounced(text.trim()), 250);
    return () => clearTimeout(t);
  }, [text]);

  const q = useQuery({
    queryKey: mwKeys.search(debounced),
    queryFn: () => searchSymbols(debounced),
    enabled: debounced.length > 0 && debounced.length <= 60,
    staleTime: 5 * 60 * 1000,
  });
  const results = q.data?.results ?? [];
  const showAsk = debounced.length > 2;
  const count = results.length + (showAsk ? 1 : 0);

  async function ask() {
    const question = `Help me understand this from an Australian investor's point of view (general information only): ${debounced}`;
    setOpen(false);
    openAdvisorPopup({ question });
  }
  function choose(i: number) {
    if (i < results.length) {
      setOpen(false);
      void navigate({ to: "/app/invest/holding/$symbol", params: { symbol: results[i].symbol } });
    } else if (showAsk) void ask();
  }

  return (
    <div className="mw-search">
      <label className="mw-search-box">
        <Search aria-hidden />
        <span className="sr-only">Search shares, ETFs or crypto</span>
        <input ref={inputRef} type="search" value={text} placeholder="Search ASX or US shares, ETFs or crypto"
          role="combobox" aria-expanded={open && count > 0} aria-controls={listId} aria-autocomplete="list"
          aria-activedescendant={open && count ? `${listId}-${active}` : undefined}
          onChange={(e) => { setText(e.target.value); setOpen(true); setActive(0); }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(count - 1, a + 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
            else if (e.key === "Enter" && count) { e.preventDefault(); choose(active); }
            else if (e.key === "Escape") setOpen(false);
          }} />
      </label>
      {open && debounced && (
        <ul className="mw-results" id={listId} role="listbox" aria-label="Search results">
          {q.isLoading && <li className="mw-result-empty">Searching…</li>}
          {!q.isLoading && !results.length && !showAsk && <li className="mw-result-empty">No matches yet. Try a ticker such as CBA or AAPL.</li>}
          {results.map((r, i) => (
            <li key={r.symbol} role="option" id={`${listId}-${i}`} aria-selected={active === i}>
              <button type="button" className="mw-result" data-active={active === i} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(i)}>
                <span className="mw-result-sym">{displaySymbol(r.symbol)}</span>
                <span className="mw-result-name">{r.name}</span>
                <span className="mw-result-type">{[marketTag(r.symbol), r.type].filter(Boolean).join(" · ")}</span>
              </button>
            </li>
          ))}
          {showAsk && (
            <li role="option" id={`${listId}-${results.length}`} aria-selected={active === results.length}>
              <button type="button" className="mw-result" data-active={active === results.length} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(results.length)}>
                <Sparkles aria-hidden />
                <span className="mw-result-name" style={{ color: "var(--mh-ink)" }}>Ask HelloMaal about “{debounced}”</span>
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
});
