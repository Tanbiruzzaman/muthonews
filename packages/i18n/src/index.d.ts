export declare const LOCALES: readonly ["en", "bn"];
export type Language = (typeof LOCALES)[number];

export interface TranslationShape {
  site: {
    title: string;
    description: string;
  };
  navigation: {
    home: string;
    articles: string;
    categories: string;
    authors: string;
  };
  search: {
    label: string;
    placeholder: string;
  };
  newsroom: Record<"brand" | "languageEnglish" | "languageBengali" | "copyright" | "dashboard" | "users" | "roles" | "permissions" | "authors" | "categories" | "media" | "articles" | "menus" | "settings" | "auditLogs" | "profile" | "logout" | "login" | "email" | "password" | "signIn" | "welcome" | "subtitle" | "currentUser" | "currentRoles" | "language" | "theme" | "light" | "dark" | "system" | "notifications" | "noNotifications" | "articlesMetric" | "drafts" | "pendingReview" | "published" | "mediaMetric" | "auditMetric" | "overview" | "comingSoon" | "emptyTitle" | "emptyDescription" | "errorTitle" | "errorDescription" | "loading" | "search" | "page" | "previous" | "next" | "cancel" | "confirm" | "close" | "unauthorizedTitle" | "unauthorizedDescription" | "forbiddenTitle" | "forbiddenDescription" | "notFoundTitle" | "notFoundDescription" | "serverErrorTitle" | "serverErrorDescription" | "backDashboard" | "logoutConfirm" | "username" | "role" | "user" | "authError" | "notificationPlaceholder" | "tableEmpty" | "rowsPerPage" | "navigation" | "toggleMenu" | "toggleTheme" | "accountMenu" | "dashboardIntro" | "statPlaceholder" | "status" | "actions" | "save" | "required", string>;
}

export declare const translations: Record<Language, TranslationShape>;
export declare function getTranslations(language: Language): TranslationShape;
export declare function isLanguage(value: unknown): value is Language;
