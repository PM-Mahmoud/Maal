// What a member wants to work on first: asked on /welcome, changed later in
// Settings › Profile. Ids must match lib/welcome.js (the server drops others).
import type { ReactNode } from "react";
import { CircleHelp, Gauge, Landmark, MessageCircle, Sprout, Wallet } from "lucide-react";

export const GOALS: { id: string; label: string; icon: ReactNode }[] = [
  { id: "understand", label: "Understand my money", icon: <Gauge size={18} strokeWidth={1.75} /> },
  { id: "debt", label: "Pay down debt", icon: <Wallet size={18} strokeWidth={1.75} /> },
  { id: "super", label: "Grow my super", icon: <Landmark size={18} strokeWidth={1.75} /> },
  { id: "invest", label: "Grow my wealth", icon: <Sprout size={18} strokeWidth={1.75} /> },
  { id: "ask", label: "Use HelloMaal AI", icon: <MessageCircle size={18} strokeWidth={1.75} /> },
  { id: "unsure", label: "Not sure yet", icon: <CircleHelp size={18} strokeWidth={1.75} /> },
];

/** Adds or removes one goal, keeping the list's own order. */
export const toggleGoal = (picked: string[], id: string): string[] =>
  GOALS.map((g) => g.id).filter((g) => (g === id ? !picked.includes(g) : picked.includes(g)));
