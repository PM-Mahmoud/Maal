import { useCallback } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { optScalar, optString, searchSchema } from "@/lib/search-params";
import { VaultPage, type VaultView } from "@/components/maal/vault/VaultPage";

// Vault (Stage 3, Figma page 28). ?folder=mine|all|<id> opens a folder (or
// every file); ?doc=<key> opens a "From HelloMaal" document in the drawer.
const validateSearch = searchSchema({
  folder: optScalar(),
  doc: optString(40),
});

export const Route = createFileRoute("/_authenticated/app/vault")({ component: Vault, validateSearch });

function toView(folder: unknown): VaultView {
  if (folder === "mine") return { kind: "folder", id: null };
  if (folder === "all") return { kind: "all" };
  const s = typeof folder === "number" ? String(folder) : typeof folder === "string" ? folder : "";
  return /^[1-9]\d{0,17}$/.test(s) ? { kind: "folder", id: s } : { kind: "overview" };
}

function Vault() {
  const { folder, doc } = Route.useSearch();
  const navigate = useNavigate();
  const view = toView(folder);
  const onView = useCallback((v: VaultView) => {
    const f = v.kind === "all" ? "all" : v.kind === "folder" ? v.id ?? "mine" : undefined;
    navigate({ to: "/app/vault", search: f ? { folder: f } : {} });
  }, [navigate]);
  const onDoc = useCallback((key: string | undefined) => {
    navigate({ to: "/app/vault", search: (s: Record<string, unknown>) => ({ ...s, doc: key }), replace: true });
  }, [navigate]);
  return <VaultPage view={view} docKey={doc} onView={onView} onDoc={onDoc} />;
}
