import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { hasNotified, registerServiceInterest, rememberNotified } from "@/components/maal/coming-soon/interest";
import "../services.css";

type InterestStatus = "idle" | "pending" | "saved";

const interestStatus = new Map<string, InterestStatus>();
const interestListeners = new Set<() => void>();

function subscribeToInterest(listener: () => void) {
  interestListeners.add(listener);
  return () => { interestListeners.delete(listener); };
}

function setInterestStatus(key: string, status: InterestStatus) {
  interestStatus.set(key, status);
  interestListeners.forEach((listener) => listener());
}

export function ServiceNotify({ interestKey, className, children, label }: {
  interestKey: string;
  className?: string;
  children?: ReactNode;
  label?: string;
}) {
  const getStatus = () => interestStatus.get(interestKey) ?? (hasNotified(interestKey) ? "saved" : "idle");
  const status = useSyncExternalStore(subscribeToInterest, getStatus, () => "idle" as const);

  async function notify() {
    if (getStatus() !== "idle") return;
    setInterestStatus(interestKey, "pending");
    try {
      await registerServiceInterest(interestKey);
      rememberNotified(interestKey);
      setInterestStatus(interestKey, "saved");
      toast.success("We’ll let you know when it’s available.");
    } catch (error) {
      setInterestStatus(interestKey, "idle");
      toast.error(error instanceof Error ? error.message : "Couldn’t save your interest. Please try again.");
    }
  }

  return (
    <button
      type="button"
      className={className ? `service-cta ${className}` : "service-cta"}
      aria-label={status === "idle" ? label : undefined}
      aria-busy={status === "pending"}
      disabled={status !== "idle"}
      onClick={notify}
    >
      {status === "saved" ? "Interest registered" : status === "pending" ? "Saving…" : children ?? "Notify me"}
    </button>
  );
}

export function ServiceFaq({ items }: { items: readonly { question: string; answer: string }[] }) {
  const id = useId();
  const rowRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [edges, setEdges] = useState({ start: true, end: true });

  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const update = () => setEdges({
      start: row.scrollLeft <= 1,
      end: row.scrollLeft + row.clientWidth >= row.scrollWidth - 1,
    });
    update();
    row.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(row);
    return () => {
      observer.disconnect();
      row.removeEventListener("scroll", update);
    };
  }, []);

  function move(direction: -1 | 1) {
    const row = rowRef.current;
    if (!row) return;
    const cardWidth = row.firstElementChild?.getBoundingClientRect().width ?? row.clientWidth;
    const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    row.scrollBy({ left: direction * (cardWidth + gap), behavior: reduceMotion ? "instant" : "smooth" });
  }

  return (
    <section className="service-panel" aria-labelledby={`${id}-heading`}>
      <header className="service-faq-header">
        <h2 className="service-panel-label" id={`${id}-heading`}>Frequently asked questions</h2>
        <div className="service-faq-controls">
          <button type="button" aria-label="Previous questions" disabled={edges.start} onClick={() => move(-1)}>
            <ChevronLeft size={18} aria-hidden />
          </button>
          <button type="button" aria-label="More questions" disabled={edges.end} onClick={() => move(1)}>
            <ChevronRight size={18} aria-hidden />
          </button>
        </div>
      </header>
      <ul ref={rowRef} className="service-faq-list">
        {items.map(({ question, answer }, index) => {
          const expanded = open === question;
          const answerId = `${id}-answer-${index}`;
          return (
            <li key={question} className="service-faq-card">
              <h3>{question}</h3>
              <p id={answerId} hidden={!expanded}>{answer}</p>
              <button type="button" aria-expanded={expanded} aria-controls={answerId}
                aria-label={`${expanded ? "Show less" : "Read more"} about ${question}`}
                onClick={() => setOpen(expanded ? null : question)}>
                {expanded ? "Show less" : "Read more"}
                <ArrowUpRight size={15} aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
