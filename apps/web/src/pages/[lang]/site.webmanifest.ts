import type { APIRoute, GetStaticPaths } from "astro";
import { getTranslations, type Language } from "@muthonews/i18n";

export const getStaticPaths: GetStaticPaths = () =>
  (["en", "bn"] as const).map((lang) => ({ params: { lang } }));

export const GET: APIRoute = ({ params }) => {
  const language = params.lang as Language;
  const site = getTranslations(language).site;

  return new Response(
    JSON.stringify({
      name: site.title,
      short_name: site.title,
      description: site.description,
      icons: [
        {
          src: "/web-app-manifest-192x192.png",
          sizes: "192x192",
          type: "image/png",
          purpose: "maskable",
        },
        {
          src: "/web-app-manifest-512x512.png",
          sizes: "512x512",
          type: "image/png",
          purpose: "maskable",
        },
      ],
      theme_color: "#ffffff",
      background_color: "#ffffff",
      display: "standalone",
    }),
    { headers: { "Content-Type": "application/manifest+json; charset=utf-8" } },
  );
};
