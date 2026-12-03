import { useCallback, useEffect, useState } from "react";
export function useRouter() {
  const [path, setPath] = useState(typeof window === "undefined" ? "/" : window.location.pathname);
  useEffect(() => { const handle = () => setPath(window.location.pathname); window.addEventListener("popstate", handle); return () => window.removeEventListener("popstate", handle); }, []);
  const navigate = useCallback((to: string, replace = false) => { if (typeof window === "undefined") return; window.history[replace ? "replaceState" : "pushState"]({}, "", to); setPath(to); window.scrollTo(0, 0); }, []);
  return { path, navigate };
}
