import { createFileRoute } from "@tanstack/react-router";

import { useState } from "react";
import { generateReport, emailDataFile } from "@/lib/report.functions";
import { Check } from "lucide-react";
import "@/components/maal/page/page.css";

import { UsageLimitError } from "@/lib/usage-limit.mjs";
import { UsageLimitPrompt } from "@/components/maal/UsageLimitPrompt";

const DATASETS = [
  { v: "net_worth", label: "Net worth history" },
  { v: "balances", label: "Balance summary" },
  { v: "transactions", label: "Transactions" },
  { v: "goals", label: "Goals" },
] as const;
const FILE_TYPES = [
  { v: "csv", label: "CSV" },
  { v: "excel", label: "Excel" },
] as const;

export const Route = createFileRoute("/_authenticated/app/report")({
  component: ReportPage,
});

function ReportPage() {
  const gen = generateReport;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFile, setLastFile] = useState<string | null>(null);
  const [closeMonth, setCloseMonth] = useState(() => { const d = new Date(); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 7); });
  const [closeMsg, setCloseMsg] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState<string | null>(null);
  async function downloadCompleteExport(format: "json" | "csv") {
    setExportBusy(format); setError(null);
    try {
      const response = await fetch("/api/v1/financial-export", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ format }) });
      const body = await response.json(); if (!response.ok) throw new Error(body.error || "Could not export data.");
      const bytes = Uint8Array.from(atob(body.base64), (char) => char.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: body.mime }));
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = body.filename; anchor.click(); URL.revokeObjectURL(url);
    } catch (e: any) { setError(e?.message ?? "Could not export data."); }
    finally { setExportBusy(null); }
  }
  async function createClose() {
    setBusy(true); setError(null); setCloseMsg(null);
    try {
      const response = await fetch(`/api/v1/monthly-closes/${closeMonth}`, { method: "POST", credentials: "include" });
      const body = await response.json(); if (!response.ok) throw new Error(body.error || "Could not close the month.");
      setCloseMsg(`${body.month} closed · ${String(body.payload_hash).slice(0, 12)}…`);
    } catch (e: any) { setError(e?.message ?? "Could not close the month."); }
    finally { setBusy(false); }
  }

  async function build() {
    setBusy(true); setError(null); setLastFile(null);
    try {
      const res = await gen();
      if (!res || typeof res.filename !== "string" || typeof res.base64 !== "string") {
        throw new Error("The report response was malformed — please try again.");
      }
      const { filename, base64 } = res;
      const bin = atob(base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = filename; a.click();
      URL.revokeObjectURL(url);
      setLastFile(filename);
    } catch (e: any) {
      setError(e?.message ?? "Could not generate report.");
    } finally { setBusy(false); }
  }

  // Email-a-data-file (PR 11)
  const [dataset, setDataset] = useState<string>("net_worth");
  const [fileType, setFileType] = useState<string>("csv");
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailMsg, setEmailMsg] = useState<string | null>(null);
  const [emailLimit, setEmailLimit] = useState<string | null>(null);
  const [emailErr, setEmailErr] = useState<string | null>(null);

  async function emailFile() {
    setEmailBusy(true); setEmailMsg(null); setEmailErr(null); setEmailLimit(null);
    try {
      const { emailedTo, filename } = await emailDataFile(fileType, dataset);
      setEmailMsg(`Sent ${filename} to ${emailedTo}.`);
    } catch (e: any) {
      if (e instanceof UsageLimitError) setEmailLimit(e.message);
      else setEmailErr(e?.message ?? "Could not generate the file.");
    } finally { setEmailBusy(false); }
  }

  return (
    <div className="mp"><div className="mp-body" style={{ maxWidth: 880 }}>
      <div>
        <h1 className="mh-greeting">Your CFO report, in one PDF</h1>
        <p className="mp-lede" style={{ marginTop: 6 }}>
          A clean snapshot of your HelloMaal Score, retirement outlook, asset register, and a 5-step action plan.
        </p>
      </div>

      <div className="mp-card mp-section">
        <ul className="mp-list mp-features">
          <li><Tick /> HelloMaal Score, pillar breakdown, net worth</li>
          <li><Tick /> Retirement projection vs ASFA target</li>
          <li><Tick /> Itemised assets & debts statement</li>
          <li><Tick /> 5-step prioritised action plan</li>
        </ul>
        <div>
          <button type="button" onClick={build} disabled={busy} className="mh-btn-ink">
            {busy ? "Generating…" : "Generate PDF report"}
          </button>
        </div>
        {lastFile && <p className="mp-small" role="status" style={{ margin: 0, color: "var(--mh-good)" }}>Downloaded {lastFile}</p>}
        {error && <p className="mp-error" role="alert">{error}</p>}
      </div>

      <div className="mp-card mp-section">
        <div>
          <h2 className="mp-h3">Monthly financial close</h2>
          <p className="mp-text" style={{ marginTop: 4 }}>Create an immutable record of balances, cash flow, reconciliation exceptions, and investment performance.</p>
        </div>
        <div className="mp-actions" style={{ alignItems: "flex-end", gap: 12 }}>
          <label className="mp-field"><span className="mp-field-label">Month</span><input type="month" value={closeMonth} onChange={(e) => setCloseMonth(e.target.value)} className="mp-input" /></label>
          <button type="button" onClick={createClose} disabled={busy} className="mh-btn-outline" style={{ height: 44 }}>Close month</button>
        </div>
        {closeMsg && <p className="mp-small" role="status" style={{ margin: 0, color: "var(--mh-good)" }}>{closeMsg}</p>}
      </div>

      <div className="mp-card mp-section">
        <div>
          <h2 className="mp-h3">Complete financial export</h2>
          <p className="mp-text" style={{ marginTop: 4 }}>Download all financial records and audit history in a portable, lossless format.</p>
        </div>
        <div className="mp-actions">
          <button type="button" onClick={() => downloadCompleteExport("json")} disabled={!!exportBusy} className="mh-btn-outline">{exportBusy === "json" ? "Preparing…" : "Download JSON"}</button>
          <button type="button" onClick={() => downloadCompleteExport("csv")} disabled={!!exportBusy} className="mh-btn-outline">{exportBusy === "csv" ? "Preparing…" : "Download CSV"}</button>
        </div>
      </div>

      {/* Email a data file (Pro/Max) */}
      <div className="mp-card mp-section">
        <div>
          <h2 className="mp-h3">Email me my data as a file</h2>
          <p className="mp-text" style={{ marginTop: 4 }}>Built from your own HelloMaal data and sent to your inbox. Pro & Max plans.</p>
        </div>
        <div className="mp-actions" style={{ alignItems: "flex-end", gap: 12 }}>
          <label className="mp-field">
            <span className="mp-field-label">Data</span>
            <select value={dataset} onChange={(e) => setDataset(e.target.value)} className="mp-input">
              {DATASETS.map((d) => <option key={d.v} value={d.v}>{d.label}</option>)}
            </select>
          </label>
          <label className="mp-field">
            <span className="mp-field-label">Format</span>
            <select value={fileType} onChange={(e) => setFileType(e.target.value)} className="mp-input">
              {FILE_TYPES.map((t) => <option key={t.v} value={t.v}>{t.label}</option>)}
            </select>
          </label>
          <button type="button" onClick={emailFile} disabled={emailBusy} className="mh-btn-outline" style={{ height: 44 }}>
            {emailBusy ? "Sending…" : "Email me this file"}
          </button>
        </div>
        {emailMsg && <p className="mp-small" role="status" style={{ margin: 0, color: "var(--mh-good)" }}>{emailMsg}</p>}
        {emailLimit && <UsageLimitPrompt message={emailLimit} />}
        {emailErr && <p role="alert" className="mp-error">{emailErr}</p>}
      </div>
    </div></div>
  );
}

function Tick() {
  return <Check aria-hidden />;
}
