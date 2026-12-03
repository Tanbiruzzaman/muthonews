import type { Session } from "../types/auth";
const KEY = "mutho.newsroom.session";
export const sessionStore = {
  read(): Session | null {
    if (typeof window === "undefined") return null;
    try { const raw = localStorage.getItem(KEY); return raw ? JSON.parse(raw) as Session : null; } catch { return null; }
  },
  write(session: Session) { localStorage.setItem(KEY, JSON.stringify(session)); },
  clear() { localStorage.removeItem(KEY); },
};
