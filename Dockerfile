# syntax=docker/dockerfile:1

# Ein einziges Image: Anwendung plus das, was sie beim Start für die
# Datenbank braucht (Migrationen, Admin). Ablauf beim Containerstart:
# docker/entrypoint.sh.
#
# Debian (glibc) statt Alpine: Die sinngemäße Suche rechnet mit
# onnxruntime-node, dessen Bibliotheken glibc brauchen — unter Alpine
# scheitert das Laden auch mit gcompat (geprüft: fehlendes
# ld-linux-x86-64.so.2 bzw. Symbol fcntl64). Alle Stufen nutzen dasselbe
# Debian, damit Prisma seine Engines für genau diese Plattform erzeugt
# (debian-openssl-3.0.x).

FROM node:22-bookworm-slim AS deps
WORKDIR /app
# openssl: Prisma erkennt daran die OpenSSL-Version der Engines.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json* ./
COPY prisma ./prisma
RUN npm ci

# ---------------------------------------------------------------------------
# Embedding-Modell der Suche einbacken (zur Laufzeit wird nichts geladen,
# TRANSFORMERS_OFFLINE=1). Eigene Stufe: bleibt im Cache, solange sich die
# Abhängigkeiten nicht ändern.
# ---------------------------------------------------------------------------
FROM deps AS model
COPY docker/fetch-model.mjs ./docker/fetch-model.mjs
ENV TRANSFORMERS_CACHE_DIR=/opt/models
RUN node docker/fetch-model.mjs

FROM node:22-bookworm-slim AS builder
WORKDIR /app
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# DATABASE_URL wird zur Buildzeit nur von `prisma generate` gelesen, nicht
# verbunden — ein Platzhalter genügt.
ENV DATABASE_URL="postgresql://placeholder:placeholder@localhost:5432/placeholder"
# Build-Angabe für die Fußzeile („Build 2026.11.19 · 68c8471“), von der
# GitHub-Action übergeben (JJJJ.MM.TT und Commit). Next.js setzt
# NEXT_PUBLIC_* beim Build fest ein; leer = „Build lokal“ (lib/build-info.ts).
# Erst hier deklariert, damit die Stufen davor im Cache bleiben.
ARG BUILD_DATE=""
ARG BUILD_SHA=""
ENV NEXT_PUBLIC_BUILD_DATE=$BUILD_DATE NEXT_PUBLIC_BUILD_SHA=$BUILD_SHA
RUN npx prisma generate && npm run build

# ---------------------------------------------------------------------------
# Laufzeit-Pakete der Suche: @huggingface/transformers mit onnxruntime-node
# und sharp, in den Versionen aus package-lock.json. Next bündelt sie nicht
# (serverExternalPackages in next.config.mjs); das Standalone-Bundle bekommt
# sie hier vollständig dazu. Verschlankt (zusammen mehrere hundert MB):
#   - onnxruntime-node: nur die CPU-Bibliothek der eigenen Architektur (keine
#     anderen Betriebssysteme, kein CUDA/TensorRT);
#   - onnxruntime-web und die Browser-Builds von transformers: im Node-Build
#     von transformers schon enthalten bzw. nie geladen.
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim AS search-runtime
WORKDIR /src
COPY --from=deps /app/node_modules ./node_modules
COPY package-lock.json docker/prisma-cli-closure.mjs ./
RUN set -e; \
    for dir in $(node prisma-cli-closure.mjs package-lock.json @huggingface/transformers); do \
      if [ -d "$dir" ]; then mkdir -p "$(dirname "/opt/search/$dir")" && cp -a "$dir" "/opt/search/$dir"; fi; \
    done; \
    cd /opt/search/node_modules; \
    case "$(uname -m)" in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; *) arch="" ;; esac; \
    ort=onnxruntime-node/bin; \
    if [ -n "$arch" ] && [ -d "$ort" ]; then \
      for d in "$ort"/napi-v*/*/*; do \
        case "$d" in */linux/"$arch") ;; *) rm -rf "$d" ;; esac; \
      done; \
      rm -f "$ort"/napi-v*/linux/"$arch"/libonnxruntime_providers_cuda.so "$ort"/napi-v*/linux/"$arch"/libonnxruntime_providers_tensorrt.so; \
    fi; \
    ls "$ort"/napi-v*/linux/"$arch"/onnxruntime_binding.node; \
    rm -rf onnxruntime-web @huggingface/transformers/node_modules/onnxruntime-web; \
    cd @huggingface/transformers/dist; \
    rm -f transformers.js transformers.min.js transformers.web.js transformers.web.min.js ort-wasm-*

# ---------------------------------------------------------------------------
# Prisma-CLI für `prisma migrate deploy` — nur das Paket `prisma` und seine
# Abhängigkeiten (gut 30 Ordner statt der kompletten node_modules), in genau
# den Versionen aus package-lock.json, wie `npm ci` sie in der deps-Stufe
# installiert hat. Die Schema-Engine (Rust-Binärdatei, von `migrate deploy`
# gebraucht) hat der postinstall von @prisma/engines dort schon für
# debian-openssl-3.0.x geladen.
#
# Entfernt wird, was `migrate deploy`/`migrate resolve`/`db execute` nicht
# brauchen (zusammen ~85 MB):
#   - Query-Engine (2 Kopien): das CLI bekommt über PRISMA_QUERY_ENGINE_LIBRARY
#     die aus dem Next-Standalone-Bundle (docker/prisma.sh). Ohne diese Variable
#     würde das CLI versuchen, die fehlende Engine herunterzuladen.
#   - prisma-client (Vorlage für `prisma generate`), WebAssembly-Query-Engines
#     und -Compiler (Studio, Driver-Adapter), Quelltexte und Typdateien
#     von effect.
# Nach einem Prisma-Update die Prüfschritte aus
# docs/betrieb/migrationen.md ("Prisma-CLI im Image") wiederholen.
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim AS prisma-cli
WORKDIR /src
COPY --from=deps /app/node_modules ./node_modules
COPY package-lock.json docker/prisma-cli-closure.mjs ./
RUN for dir in $(node prisma-cli-closure.mjs package-lock.json); do \
      mkdir -p "$(dirname "/opt/prisma-cli/$dir")" && cp -a "$dir" "/opt/prisma-cli/$dir"; \
    done \
 && cd /opt/prisma-cli/node_modules \
 && test -x @prisma/engines/schema-engine-debian-openssl-3.0.x \
 && rm -rf @prisma/engines/libquery_engine-* prisma/libquery_engine-* \
           prisma/prisma-client prisma/build/query_engine_bg.* prisma/build/query_compiler_bg.* \
           effect/src \
 && find . \( -name '*.d.ts' -o -name '*.d.ts.map' -o -name '*.d.mts' -o -name '*.d.cts' \) -delete

# ---------------------------------------------------------------------------
# Laufzeit-Image
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
# Prisma-CLI: kein "Update available"-Kasten, keine Telemetrie-Anfrage.
ENV PRISMA_HIDE_UPDATE_MESSAGE=1 CHECKPOINT_DISABLE=1
# Modell der Suche: eingebacken, nie aus dem Netz (lib/search/embedder.ts).
ENV TRANSFORMERS_CACHE_DIR=/opt/models TRANSFORMERS_OFFLINE=1 HF_HUB_OFFLINE=1

# openssl: Prisma (Engines, OpenSSL-Erkennung). wget: Healthcheck im Stack
# (docker-compose.yml) — unter Alpine war es Teil von BusyBox.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates wget \
 && rm -rf /var/lib/apt/lists/*

# Dieselbe Identität wie im früheren Alpine-Image: Benutzer nextjs (uid 1001)
# mit Hauptgruppe 65533 (dort „nogroup“) — media-init im Stack prüft genau
# 1001:65533 —, dazu die Gruppe nodejs (gid 1001) für die Programmdateien.
RUN groupadd --system --gid 1001 nodejs \
 && groupadd --system --gid 65533 nextjs \
 && useradd --system --uid 1001 --gid 65533 --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin nextjs

# Bilderordner. Im Stack wird ${DATA_ROOT}/media darübergemountet (Rechte
# richtet dort der Dienst media-init ein); angelegt wird er hier, damit das
# Image auch ohne Mount startet und /api/health "ok" meldet — die Bilder
# liegen dann nur im Container und sind mit ihm weg.
# Bewusst kein VOLUME: das würde bei jedem Start ohne Mount stillschweigend
# ein anonymes Volume anlegen, das bei Updates nicht mitwandert und in
# keiner Sicherung auftaucht. Der Bind-Mount in docker-compose.yml ist der
# einzige vorgesehene Speicherort.
RUN mkdir -p /data/media && chown nextjs:nodejs /data/media
ENV MEDIA_DIR=/data/media

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
# Laufzeit-Pakete der Suche über das Standalone-Bundle (gehören root, nur lesbar).
COPY --from=search-runtime /opt/search/node_modules ./node_modules
COPY --from=model /opt/models /opt/models

# Schema und Migrationen (gehören root, für die App nur lesbar), Prisma-CLI,
# Startskript. Kein `prisma generate` zur Laufzeit: der Client liegt fertig
# im Standalone-Bundle.
COPY prisma/schema.prisma ./prisma/schema.prisma
COPY prisma/migrations ./prisma/migrations
COPY --from=prisma-cli /opt/prisma-cli /opt/prisma-cli
COPY docker/seed-admin.mjs ./docker/seed-admin.mjs
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
COPY docker/prisma.sh /usr/local/bin/prisma
# sed: falls die Skripte unter Windows mit CRLF ausgecheckt wurden.
RUN sed -i 's/\r$//' /usr/local/bin/entrypoint.sh /usr/local/bin/prisma \
 && chmod 755 /usr/local/bin/entrypoint.sh /usr/local/bin/prisma

USER nextjs
EXPOSE 3000
ENV PORT=3000 HOSTNAME=0.0.0.0

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["node", "server.js"]
