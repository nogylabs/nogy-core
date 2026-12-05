# Backend Dockerfile for NoGira Core
FROM node:22-alpine AS build
WORKDIR /app

# Install OpenSSL for Prisma
RUN apk add --no-cache openssl

COPY package*.json ./
COPY vendor/email-branding ./vendor/email-branding
RUN npm ci
COPY . ./
# Same pattern as nogira-worker: generate the client before tsc (schema is present after COPY).
# Runtime migrate/generate for QA/dev DB still happens in the entrypoint; this is compile-only.
RUN npx prisma generate && npm run build

FROM node:22-alpine AS production
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=4000
ENV JWT_SECRET=""
ENV CORS_ORIGIN=http://localhost:3003

# Install runtime deps including OpenSSL for Prisma and Chromium for wiki PDF export (NG-722-P14)
RUN apk add --no-cache \
    dumb-init \
    curl \
    openssl \
    chromium \
    nss \
    freetype \
    harfbuzz \
    ca-certificates \
    ttf-freefont

ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

COPY package*.json ./
COPY vendor/email-branding ./vendor/email-branding
COPY prisma ./prisma
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY --from=build /app/assets/challenge ./assets/challenge
COPY docker-entrypoint.sh /docker-entrypoint.sh
RUN chmod +x /docker-entrypoint.sh

EXPOSE ${PORT}

HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
  CMD curl -f http://localhost:${PORT}/api/health || exit 1

ENTRYPOINT ["dumb-init", "--"]
CMD ["/docker-entrypoint.sh"]

