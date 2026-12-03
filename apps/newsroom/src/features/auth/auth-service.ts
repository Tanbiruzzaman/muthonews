import { apiClient } from "../../services/api-client";
import { sessionStore } from "../../stores/session";
import type { Session } from "../../types/auth";
export const authService = {
  async restore() {
    const current = sessionStore.read();
    if (!current?.refreshToken) return null;
    try {
      const next = await apiClient.post<Session>("/auth/refresh", { refreshToken: current.refreshToken });
      sessionStore.write(next);
      return next;
    } catch { sessionStore.clear(); return null; }
  },
  async login(email: string, password: string) { const session = await apiClient.post<Session>("/auth/login", { email, password }); sessionStore.write(session); return session; },
  async logout() { const session = sessionStore.read(); try { if (session?.refreshToken) await apiClient.post("/auth/logout", { refreshToken: session.refreshToken }); } finally { sessionStore.clear(); } },
};
