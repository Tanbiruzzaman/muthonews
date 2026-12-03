import type { Link } from "../types";
import type { Language } from "@muthonews/i18n";

export const SITE = {
  author: "Tanbiruzzaman",
  url: import.meta.env.PUBLIC_SITE_URL ?? (import.meta.env.DEV ? "http://localhost:4321" : "https://muthonews.com"),
  locale: "en-US",
  dir: "ltr",
  charset: "UTF-8",
  basePath: "/",
  postsPerPage: 4,
};

const BENGALI_LINK_TEXT: Record<string, string> = {
  Technology: "প্রযুক্তি",
  Programming: "প্রোগ্রামিং",
  Lifestyle: "জীবনধারা",
  Productivity: "উৎপাদনশীলতা",
  Health: "স্বাস্থ্য",
  Finance: "অর্থনীতি",
  "About us": "আমাদের সম্পর্কে",
  Authors: "লেখকবৃন্দ",
  Contact: "যোগাযোগ",
  Privacy: "গোপনীয়তা",
  Terms: "ব্যবহারের শর্তাবলি",
  "Cookie Policy": "কুকি নীতি",
  RSS: "আরএসএস",
  Sitemap: "সাইটম্যাপ",
};

export function localizedLinkText(text: string, language: Language) {
  return language === "bn" ? BENGALI_LINK_TEXT[text] ?? text : text;
}

export const NAVIGATION_LINKS: Link[] = [
  {
    href: "/categories/technology",
    text: "Technology",
  },
  {
    href: "/categories/programming",
    text: "Programming",
  },
  {
    href: "/categories/lifestyle",
    text: "Lifestyle",
  },
  {
    href: "/categories/productivity",
    text: "Productivity",
  },
  {
    href: "/categories/health",
    text: "Health",
  },
  {
    href: "/categories/finance",
    text: "Finance",
  },
];

export const OTHER_LINKS: Link[] = [
  {
    href: "/about",
    text: "About us",
  },
  {
    href: "/authors",
    text: "Authors",
  },
  {
    href: "/contact",
    text: "Contact",
  },
  {
    href: "/privacy",
    text: "Privacy",
  },
  {
    href: "/terms",
    text: "Terms",
  },
  {
    href: "/cookie-policy",
    text: "Cookie Policy",
  },
  {
    href: "/rss.xml",
    text: "RSS",
  },
  {
    href: "/sitemap-index.xml",
    text: "Sitemap",
  },
];

export const SOCIAL_LINKS: Link[] = [
  {
    href: "https://github.com",
    text: "GitHub",
    icon: "github",
  },
  {
    href: "httpe://www.t.me",
    text: "Telegram",
    icon: "telegram",
  },
  {
    href: "https://x.com/MuthoNews",
    text: "Twitter",
    icon: "newTwitter",
  },
  {
    href: "https://www.facebook.com/muthonews.fb",
    text: "Facebook",
    icon: "facebook",
  },
];
