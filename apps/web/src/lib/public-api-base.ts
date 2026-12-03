const configuredApiBase = import.meta.env.PUBLIC_API_URL?.trim();

export const publicApiBase = (configuredApiBase || (import.meta.env.DEV
  ? "http://localhost:3001/api/v1"
  : "https://api.muthonews.com/api/v1")).replace(/\/+$/, "");

export function publicApiUrl(path: string): string {
  return new URL(path.replace(/^\/+/, ""), `${publicApiBase}/`).href;
}
