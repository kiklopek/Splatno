const path = require("path");

const isDev = process.env.NODE_ENV === "development";
const publicIndexingEnabled = process.env.NODE_ENV === "production" &&
  (!process.env.VERCEL_ENV || process.env.VERCEL_ENV === "production");
// Lokální vývoj proti `supabase start` běží na loopbacku (http://127.0.0.1:54321).
// Bez jeho originu CSP zablokuje přímý upload dokladů do Storage. Přidává se
// jen ve vývoji a jen pro loopback; produkční politika zůstává beze změny.
const localSupabaseOrigin = (() => {
  if (!isDev) return "";
  try {
    const url = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || "");
    return ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ? ` ${url.origin}` : "";
  } catch {
    return "";
  }
})();
const csp = `
  default-src 'self';
  script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""};
  style-src 'self' 'unsafe-inline';
  img-src 'self' blob: data: https://*.supabase.co${localSupabaseOrigin};
  font-src 'self';
  connect-src 'self' https://*.supabase.co wss://*.supabase.co${localSupabaseOrigin};
  object-src 'none';
  frame-src 'self' blob:;
  base-uri 'self';
  form-action 'self';
  frame-ancestors 'none';
  ${isDev ? "" : "upgrade-insecure-requests;"}
`;

const ocrRuntimeFiles = [
  "./node_modules/@tesseract.js-data/ces/4.0.0/ces.traineddata.gz",
  "./node_modules/@tesseract.js-data/eng/4.0.0/eng.traineddata.gz",
];

// Faktura v PDF vklada Liberation Sans, aby se cestina netransliterovala
// ("Dvorak" misto "Dvořák"). Cteni je dynamicke (process.cwd() za behu),
// takze staticka analyza trasovani si ho samo nenajde -- musi byt u KAZDE
// routy, ktera PDF vytvari.
//
// Font zil driv v node_modules/pdfjs-dist, kam pnpm klade jen symlink do
// sveho store. To 22. 9. shodilo KAZDY produkcni deploy (Vercel odmitl
// zabalit "invalid deployment package -- files in symlinked directories").
// Vendorovan proto v assets/fonts/ jako obycejny soubor v repu.
const invoicePdfFonts = [
  "./assets/fonts/LiberationSans-Regular.ttf",
  "./assets/fonts/LiberationSans-Bold.ttf",
  "./public/brand/*",
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Keep localhost visually equivalent to production and prevent the floating
  // development portal from covering mobile controls. Compile/runtime errors
  // are still shown by Next.js when this indicator is disabled.
  devIndicators: false,
  // Navštívené stránky si prohlížeč 30 s pamatuje, takže přepnutí zpět je
  // okamžité (výchozí 0 s = každé kliknutí čeká na server). Po každé změně
  // dat se paměť zahodí -- viz src/components/router-cache-invalidator.tsx.
  experimental: {
    staleTimes: { dynamic: 30 },
  },
  allowedDevOrigins: ["127.0.0.1"],
  outputFileTracingRoot: path.join(__dirname),
  serverExternalPackages: ["@napi-rs/canvas", "sharp", "tesseract.js", "pdfjs-dist"],
  outputFileTracingIncludes: {
    "/og/[locale]": ["./assets/fonts/LiberationSans-Bold.ttf"],
    "/api/invoices/extract": ocrRuntimeFiles,
    "/api/invoices/[id]/pdf": invoicePdfFonts,
    "/api/v1/invoices/[id]/pdf": invoicePdfFonts,
    "/api/v1/invoices/[id]/send": invoicePdfFonts,
    "/api/invoices/creation/preview": invoicePdfFonts,
    "/api/reports/pdf": invoicePdfFonts,
    "/api/invoices/[id]/send": invoicePdfFonts,
    "/api/invoices/[id]/reminders/[reminderId]/retry": invoicePdfFonts,
    "/api/cron/check-due": invoicePdfFonts,
  },
  async redirects() {
    // Fallback for hosts serving the app without Vercel's domain redirect.
    // A 308 preserves the request method, path and query (including auth links).
    return ["splatno.cz", "www.splatno.cz", "splatno.com"].map((host) => ({
      source: "/:path*",
      has: [{ type: "host", value: host }],
      destination: "https://www.splatno.com/:path*",
      permanent: true,
    }));
  },
  async headers() {
    return [{
      source: "/api/:path*",
      headers: [{ key: "Cache-Control", value: "private, no-store" }],
    }, {
      source: "/(.*)",
      headers: [
        { key: "Content-Security-Policy", value: csp.replace(/\s{2,}/g, " ").trim() },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      ],
    }, {
      // Keep private and unknown routes out of search, including redirects and
      // non-HTML responses. Product pages and their assets must remain indexable.
      source: publicIndexingEnabled
        ? "/:path((?!en/?$|robots\\.txt$|sitemap\\.xml$|favicon\\.ico$|icon\\.png$|apple-icon\\.png$|_next/|brand/|landing/|og/).+)"
        : "/:path*",
      headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }],
    }];
  },
};

module.exports = nextConfig;
