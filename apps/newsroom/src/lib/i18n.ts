import { getTranslations, type Language } from "@muthonews/i18n";
export type { Language };
export const t = (language: Language) => getTranslations(language).newsroom;
