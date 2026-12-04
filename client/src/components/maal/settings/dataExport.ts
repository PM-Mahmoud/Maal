/** Save a Blob to the user's device via a temporary <a download>. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoke after the click has been handled so the download isn't cancelled.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const FALLBACK_NAME = "maal-data-export.zip";
const FALLBACK_ERROR = "Couldn't prepare your export. Please try again.";

function filenameFrom(header: string | null): string {
  if (!header) return FALLBACK_NAME;
  const star = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(header);
  if (star) {
    try { return decodeURIComponent(star[1].trim().replace(/^"|"$/g, "")) || FALLBACK_NAME; } catch { /* fall through */ }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain?.[1]?.trim() || FALLBACK_NAME;
}

/** Download the signed-in user's data export (zip of CSVs). Throws Error(message) on failure. */
export async function downloadDataExport(): Promise<void> {
  let res: Response;
  try {
    res = await fetch("/api/v1/data-export", { credentials: "same-origin" });
  } catch {
    throw new Error(FALLBACK_ERROR);
  }
  if (!res.ok) {
    let message = "";
    try {
      const body = await res.json();
      if (body && typeof body.error === "string") message = body.error;
    } catch { /* not JSON */ }
    throw new Error(message || FALLBACK_ERROR);
  }
  const blob = await res.blob();
  saveBlob(blob, filenameFrom(res.headers.get("Content-Disposition")));
}
