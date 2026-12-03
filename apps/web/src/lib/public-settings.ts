export type PublicSettings = {
  general: { siteTitleEn: string; siteTitleBn: string; siteTaglineEn: string; siteTaglineBn: string; siteLogo: string; favicon: string; contactEmail: string; contactPhone: string; officeAddressEn: string; officeAddressBn: string };
  branding: { primaryLogo: string; secondaryLogo: string; darkModeLogo: string; appleTouchIcon: string; defaultSocialShareImage: string };
  localization: { defaultLanguage: "en" | "bn"; supportedLanguages: string[]; timezone: string; dateFormat: string; timeFormat: string };
  seo: { defaultMetaTitleEn: string; defaultMetaTitleBn: string; defaultMetaDescriptionEn: string; defaultMetaDescriptionBn: string; defaultOpenGraphImage: string; defaultTwitterCardImage: string };
};
const apiBase = import.meta.env.PUBLIC_API_URL ?? (import.meta.env.DEV ? "http://localhost:3001/api/v1" : "https://api.muthonews.com/api/v1");
let cache: { expires: number; value: PublicSettings } | undefined;
export async function getPublicSettings(): Promise<PublicSettings | null> {
  if (cache && cache.expires > Date.now()) return cache.value;
  try {
    const response = await fetch(`${apiBase}/public/settings`, { headers: { accept: "application/json" } });
    if (!response.ok) return null;
    const value = await response.json() as PublicSettings;
    cache = { value, expires: Date.now() + 60_000 };
    return value;
  } catch { return null; }
}
