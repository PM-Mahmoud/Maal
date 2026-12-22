import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

const SLOT = "app-footer-note";

/** Where a page's own note goes, straight after the mandatory disclaimer. */
export function FooterNoteSlot() {
  return <span id={SLOT} />;
}

/** Adds a page's note to the app footer, so the page doesn't end with two. */
export function FooterNote({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setSlot(document.getElementById(SLOT)); }, []);
  return slot ? createPortal(<> {children}</>, slot) : null;
}
