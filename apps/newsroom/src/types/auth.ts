export interface Role { id: string; name: string; description?: string | null }
export interface User { id: string; username: string; email: string; status: string; roles: Role[]; permissions: string[] }
export interface Session { accessToken: string; refreshToken: string; user: User }
export interface ApiError extends Error { status: number; details?: unknown }
