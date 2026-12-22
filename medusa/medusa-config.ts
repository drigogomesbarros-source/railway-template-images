import { loadEnv, defineConfig } from "@medusajs/framework/utils";

loadEnv(process.env.NODE_ENV || "development", process.cwd());

// Railway's production setup for dtc-starter's backend: Redis-backed caching, events, workflows and locking when
// REDIS_URL is set, and uploaded files on the service's volume (served by Medusa at /static).
const redisUrl = process.env.REDIS_URL;
const backendUrl = process.env.MEDUSA_BACKEND_URL || "http://localhost:9000";

const redisModules = redisUrl
  ? [
      {
        resolve: "@medusajs/medusa/caching",
        options: { providers: [{ resolve: "@medusajs/medusa/caching-redis", id: "caching-redis", is_default: true, options: { redisUrl } }] },
      },
      { resolve: "@medusajs/medusa/event-bus-redis", options: { redisUrl } },
      { resolve: "@medusajs/medusa/workflow-engine-redis", options: { redis: { redisUrl } } },
      {
        resolve: "@medusajs/medusa/locking",
        options: { providers: [{ resolve: "@medusajs/medusa/locking-redis", id: "locking-redis", is_default: true, options: { redisUrl } }] },
      },
    ]
  : [];

module.exports = defineConfig({
  projectConfig: {
    databaseUrl: process.env.DATABASE_URL,
    redisUrl,
    workerMode: (process.env.MEDUSA_WORKER_MODE as "shared" | "worker" | "server") || "shared",
    http: {
      storeCors: process.env.STORE_CORS!,
      adminCors: process.env.ADMIN_CORS!,
      authCors: process.env.AUTH_CORS!,
      jwtSecret: process.env.JWT_SECRET,
      cookieSecret: process.env.COOKIE_SECRET,
    },
  },
  admin: {
    disable: process.env.DISABLE_MEDUSA_ADMIN === "true",
    // Localização da Doravelli, aplicada somente ao código da interface.
    // Mantém o fallback original para chaves que ainda não têm tradução.
    vite: () => ({
      plugins: [{
        name: "doravelli-pt-br",
        enforce: "pre" as const,
        transform(code: string, id: string) {
          const file = id.replace(/\\/g, "/");
          const dashboard = file.includes("/@medusajs/dashboard/");
          const drafts = file.includes("/@medusajs/draft-order/");
          if (!dashboard && !drafts) return null;
          let translated = code;
          if (dashboard) {
            translated = translated.replace(
              /\bfallbackLng\s*:\s*["']en["']/g,
              'lng: "pt-BR", fallbackLng: ["pt-BR", "en"]'
            );
            // O identificador interno antigo ptBR não é uma localidade BCP 47.
            // Normaliza a chave de recursos e a opção do perfil para que a
            // internacionalização também resolva os plurais em português.
            translated = translated.replace(/\bptBR\s*:\s*\{/g, '"pt-BR": {');
            translated = translated.replace(/(["'])ptBR\1/g, '"pt-BR"');
            const labels: Record<string, string> = {
              "Default option": "Opção padrão",
              "Default option value": "Valor padrão",
              "Default variant": "Variante padrão"
            };
            translated = translated.replace(
              /(["'])(Default option value|Default option|Default variant)\1/g,
              (_, quote: string, label: string) => quote + labels[label] + quote
            );
          }
          if (drafts) {
            translated = translated.replace(/(["'])Drafts\1/g, (_, q: string) => q + "Rascunhos" + q);
            translated = translated.replace(/(["'])\(Optional\)\1/g, (_, q: string) => q + "(Opcional)" + q);
          }
          if (translated === code) return null;
          return { code: translated, map: null };
        },
        transformIndexHtml(html: string) {
          return html.replace(/<html\b[^>]*>/i, (tag: string) => {
            if (/\blang\s*=/.test(tag)) return tag.replace(/\blang\s*=\s*["'][^"']*["']/, 'lang="pt-BR"');
            return tag.slice(0, -1) + ' lang="pt-BR">';
          });
        },
      }],
    }),
  },
  modules: [
    ...redisModules,
    {
      resolve: "@medusajs/medusa/file",
      options: {
        providers: [{ resolve: "@medusajs/medusa/file-local", id: "local", options: { upload_dir: "static", backend_url: `${backendUrl}/static` } }],
      },
    },
  ],
});
