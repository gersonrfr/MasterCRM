# Default Dockerfile - builds the API service
# To build other services, use: docker build -f Dockerfile.web . or -f Dockerfile.mcp .
#
# This file is kept for Railway's automatic detection.
# The actual API build is in Dockerfile.api

FROM node:20-alpine AS deps
RUN apk add --no-cache openssl
WORKDIR /app
ENV NODE_ENV=development
COPY chat-bullq-api/package.json chat-bullq-api/yarn.lock ./
RUN corepack enable && yarn install --frozen-lockfile --production=false

FROM node:20-alpine AS builder
RUN apk add --no-cache openssl
WORKDIR /app
ENV NODE_ENV=development
COPY --from=deps /app/node_modules ./node_modules
COPY chat-bullq-api/ .
RUN npx prisma generate
RUN yarn build

FROM node:20-alpine AS runner
RUN apk add --no-cache openssl curl tini
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001

COPY chat-bullq-api/package.json chat-bullq-api/yarn.lock ./
RUN corepack enable && yarn install --frozen-lockfile --production=true && yarn cache clean

COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=builder /app/node_modules/prisma ./node_modules/prisma
COPY --from=builder /app/dist ./dist
COPY chat-bullq-api/prisma ./prisma

RUN mkdir -p /app/uploads

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=5 \
  CMD curl -sf http://localhost:3001/docs || exit 1

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/src/main"]
