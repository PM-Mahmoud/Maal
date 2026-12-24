import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, NotebookPen, Pencil, Trash2 } from "lucide-react";
import { MaalLogo } from "@/components/maal/MaalLogo";
import { clearAdvisorMemory, getAdvisorMemory, saveAdvisorMemory } from "@/lib/advisor-memory.functions";
import { aiToast } from "./api";
import { AnswerText } from "./Markdown";
import { ConfirmDialog } from "./menus";
import "./ai.css";

const MAX = 500;
const MEMORY_MAX = 6000; // db/advisor-memory.js keeps this much
const EXAMPLES = ["I’m saving for a home deposit", "Explain terms simply", "I get paid fortnightly"];

/**
 * Personalise your answers (Figma 380:6494): custom instructions applied to
 * every answer, and what HelloMaal AI remembers from chats (edit, forget).
 * A full-screen page reached from Financial health → Financial profile.
 */
export function PersonalisePage() {
  const [state, setState] = useState<"loading" | "failed" | "ready">("loading");
  const [reload, setReload] = useState(0);
  const [instructions, setInstructions] = useState("");
  const [savedInstructions, setSavedInstructions] = useState("");
  const [memory, setMemory] = useState("");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<"instr" | "memory" | null>(null);
  const [forgetting, setForgetting] = useState(false);

  useEffect(() => {
    let live = true;
    setState("loading");
    getAdvisorMemory()
      .then((m) => { if (!live) return; setInstructions(m.customInstructions); setSavedInstructions(m.customInstructions); setMemory(m.memory); setState("ready"); })
      .catch(() => { if (live) setState("failed"); });
    return () => { live = false; };
  }, [reload]);

  async function saveInstructions() {
    setBusy("instr");
    const ok = await saveAdvisorMemory({ customInstructions: instructions.slice(0, MAX) }).catch(() => null);
    setBusy(null);
    if (ok) { setSavedInstructions(instructions); aiToast("Instructions saved."); }
    else aiToast("Couldn’t save your instructions. Try again.", "error");
  }

  async function saveMemory() {
    setBusy("memory");
    const ok = await saveAdvisorMemory({ memory: draft }).catch(() => null);
    setBusy(null);
    // Account numbers and amounts are removed when it is saved, so show what was kept.
    if (ok) { setMemory(ok.memory ?? draft); setEditing(false); aiToast("Memory saved."); }
    else aiToast("Couldn’t save the memory. Try again.", "error");
  }

  function addExample(text: string) {
    setInstructions((cur) => {
      const sep = cur.trim() ? (/[.!?]$/.test(cur.trim()) ? " " : ". ") : "";
      return (cur.trim() + sep + text + ".").slice(0, MAX);
    });
  }

  return (
    <div className="mh ai ai-pz">
      <header className="ai-pz-top">
        <Link to="/app/financial-health" search={{ view: "profile" }} className="ai-pz-back"><ChevronLeft aria-hidden />Back to Financial profile</Link>
        <Link to="/app" className="ai-pz-logo" aria-label="HelloMaal home"><MaalLogo height={28} /></Link>
        <span />
      </header>
      <main className="ai-pz-main">
        <h1 className="ai-pz-title">Personalise your answers</h1>
        <p className="ai-pz-lede">Tell HelloMaal AI how to answer, and see what it remembers about you.</p>

        {state === "loading" && <div className="ai-pz-card"><span className="mh-skel ai-skel-block" /></div>}
        {state === "failed" && (
          <div className="ai-pz-card ai-empty">
            <p>Couldn’t load your settings. Check your connection and try again.</p>
            <button type="button" className="ai-btn ai-btn--sm" onClick={() => setReload((r) => r + 1)}>Try again</button>
          </div>
        )}
        {state === "ready" && (
          <>
            <section className="ai-pz-card" aria-labelledby="pz-instr">
              <h2 id="pz-instr" className="ai-pz-h">Custom instructions</h2>
              <p className="ai-pz-sub" id="pz-instr-sub">How HelloMaal AI should respond: tone, focus and format. Applied to every answer.</p>
              <div className="ai-pz-box">
                <textarea value={instructions} maxLength={MAX} rows={2} aria-labelledby="pz-instr" aria-describedby="pz-instr-sub pz-count"
                  placeholder="For example: keep answers short and use dot points."
                  onChange={(e) => setInstructions(e.target.value)} />
                <span id="pz-count" className="ai-pz-count">{instructions.length} / {MAX}</span>
              </div>
              <div className="ai-pz-try">
                <span>Try:</span>
                {EXAMPLES.map((x) => <button key={x} type="button" className="ai-pz-chip" onClick={() => addExample(x)}>“{x}”</button>)}
              </div>
              <div className="ai-pz-actions">
                <button type="button" className="ai-btn ai-btn--primary ai-btn--sm" onClick={saveInstructions}
                  disabled={busy === "instr" || instructions === savedInstructions}>Save instructions</button>
              </div>
            </section>

            <section className="ai-pz-card" aria-labelledby="pz-mem">
              <h2 id="pz-mem" className="ai-pz-h">What HelloMaal AI remembers</h2>
              <p className="ai-pz-sub">Learned from your chats. You can edit or clear it. It never stores account numbers or balances.</p>
              {editing ? (
                <>
                  <textarea className="ai-pz-memory-edit" value={draft} rows={6} maxLength={MEMORY_MAX} autoFocus aria-label="What HelloMaal AI remembers"
                    onChange={(e) => setDraft(e.target.value)} />
                  <div className="ai-pz-actions">
                    <button type="button" className="ai-btn ai-btn--sm" onClick={() => setEditing(false)}>Cancel</button>
                    <button type="button" className="ai-btn ai-btn--primary ai-btn--sm" onClick={saveMemory} disabled={busy === "memory"}>Save memory</button>
                  </div>
                </>
              ) : memory.trim() ? (
                <>
                  <div className="ai-pz-memory"><AnswerText text={memory} /></div>
                  <div className="ai-pz-actions ai-pz-actions--split">
                    <button type="button" className="ai-btn ai-btn--sm ai-btn--danger-line" onClick={() => setForgetting(true)}><Trash2 aria-hidden />Forget everything</button>
                    <button type="button" className="ai-btn ai-btn--sm" onClick={() => { setDraft(memory); setEditing(true); }}><Pencil aria-hidden />Edit memory</button>
                  </div>
                </>
              ) : (
                <div className="ai-empty">
                  <NotebookPen aria-hidden />
                  <p>Nothing yet. HelloMaal AI builds this as you chat.</p>
                </div>
              )}
            </section>
          </>
        )}
        <p className="ai-pz-disclaimer">HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.</p>
      </main>
      {forgetting && (
        <ConfirmDialog
          title="Forget everything?"
          body="HelloMaal AI will forget what it has learned from your chats. Your chats and custom instructions stay."
          confirm="Forget everything"
          onClose={() => setForgetting(false)}
          onConfirm={async () => { await clearAdvisorMemory(); setMemory(""); aiToast("HelloMaal AI forgot what it learned."); }}
          errorText="Couldn’t clear the memory. Try again."
        />
      )}
    </div>
  );
}
