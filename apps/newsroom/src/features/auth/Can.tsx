import type { ReactNode } from "react";
import type { User } from "../../types/auth";
export function Can({ permission, user, children, fallback = null }: { permission: string; user: User | null; children: ReactNode; fallback?: ReactNode }) { return user?.permissions.includes(permission) ? children : fallback; }
