import type { APIRoute } from "astro";

const SITE_URL = "https://cue.heyparley.app";
const PATHS = ["/", "/community/", "/download/", "/privacy/"];

export const GET: APIRoute = () => {
  const entries = PATHS.map((path) => `  <url><loc>${new URL(path, SITE_URL)}</loc></url>`);
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.join("\n")}
</urlset>
`;
  return new Response(body, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
};
