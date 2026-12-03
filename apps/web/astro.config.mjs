// @ts-check
import { defineConfig } from "astro/config";
import tailwindcss from "@tailwindcss/vite";
import mdx from "@astrojs/mdx";
import sitemap from "@astrojs/sitemap";
import { modifiedTime, readingTime } from "./src/lib/utils/remarks.mjs";
import { SITE } from "./src/lib/config";
import keystatic from "@keystatic/astro";
import react from "@astrojs/react";
import { loadEnv } from "vite";
import pagefind from "astro-pagefind";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("../..", import.meta.url));
const mode = import.meta.env.MODE;
const rootEnv = loadEnv(mode, repositoryRoot, "");
const appEnv = loadEnv(mode, fileURLToPath(new URL(".", import.meta.url)), "");
const { RUN_KEYSTATIC, PUBLIC_SITE_URL } = { ...rootEnv, ...appEnv };
const siteUrl = PUBLIC_SITE_URL || (mode === "development" ? "http://localhost:4321" : "https://muthonews.com");

const integrations = [mdx(), sitemap(), pagefind()];

if (RUN_KEYSTATIC === "true") {
  integrations.push(react());
  integrations.push(keystatic());
}

// https://astro.build/config
export default defineConfig({
  output: "static",
  site: siteUrl,
  base: SITE.basePath,
  markdown: {
    remarkPlugins: [readingTime, modifiedTime],
  },
  image: {
    responsiveStyles: true,
    breakpoints: [640, 1024],
  },
  integrations,
  vite: {
    plugins: [tailwindcss()],
  },
});
