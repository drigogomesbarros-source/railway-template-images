# Medusa v2 backend and admin for Railway, built from Medusa's official dtc-starter at a pinned commit (it has
# no release tags), with this folder's config, setup script and start step.
FROM node:24-bookworm-slim
ARG DTC_COMMIT=15ef93da7d155ad990d8cc6db0296446fecbdfe6
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
RUN git init -q && git remote add origin https://github.com/medusajs/dtc-starter.git \
 && git fetch -q --depth 1 origin "$DTC_COMMIT" && git checkout -q FETCH_HEAD && rm -rf .git
COPY medusa-config.ts apps/backend/medusa-config.ts
COPY railway-setup.ts apps/backend/src/scripts/railway-setup.ts
COPY doravelli-middlewares.ts apps/backend/src/api/middlewares.ts
COPY doravelli/product-settings-route.ts apps/backend/src/api/admin/doravelli/product-settings/[id]/route.ts
COPY doravelli/product-settings-widget.tsx apps/backend/src/admin/widgets/product-settings-widget.tsx
COPY doravelli/stock-movements-route.ts apps/backend/src/api/admin/doravelli/movements/route.ts
COPY doravelli/stock-movements-page.tsx apps/backend/src/admin/routes/movimentacoes/page.tsx
COPY doravelli/business-route.ts apps/backend/src/api/admin/doravelli/business/route.ts
COPY doravelli/business-page.tsx apps/backend/src/admin/lib/doravelli-business.tsx
COPY doravelli/fornecedores-page.tsx apps/backend/src/admin/routes/fornecedores/page.tsx
COPY doravelli/compras-page.tsx apps/backend/src/admin/routes/compras/page.tsx
COPY doravelli/financeiro-page.tsx apps/backend/src/admin/routes/financeiro/page.tsx
COPY doravelli/stock-create-page.tsx apps/backend/src/admin/routes/cadastro-estoque/page.tsx
COPY doravelli/brand.tsx apps/backend/src/admin/lib/doravelli-brand.tsx
COPY doravelli/pos-route.ts apps/backend/src/api/admin/doravelli/pos/route.ts
COPY doravelli/pos-page.tsx apps/backend/src/admin/routes/pdv/page.tsx
COPY doravelli/dashboard-page.tsx apps/backend/src/admin/routes/dashboard/page.tsx
COPY doravelli/go-live.ts apps/backend/src/scripts/doravelli-go-live.ts
COPY doravelli/install-route.ts apps/backend/src/api/doravelli-install/[asset]/route.ts
RUN corepack enable && pnpm install --frozen-lockfile --filter "@dtc/backend..."
# medusa build needs about 1.5 GB of heap (it runs out of memory at 1 GB); it doesn't touch the database.
RUN cd apps/backend && NODE_OPTIONS=--max-old-space-size=2048 pnpm exec medusa build
ENV NODE_ENV=production
COPY railway-start.sh /railway-start.sh
EXPOSE 9000
CMD ["sh", "/railway-start.sh"]
