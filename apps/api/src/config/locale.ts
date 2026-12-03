import { LOCALES, type Language } from "@muthonews/i18n";
import { z } from "zod";

export const apiLocaleSchema = z.enum(LOCALES);
export type ApiLocale = Language;
