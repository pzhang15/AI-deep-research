# Stage 1: Build Next.js Observatory standalone bundle
FROM node:22-slim AS web-builder
WORKDIR /app/web
COPY web/package.json web/package-lock.json* ./
RUN npm ci || npm install
COPY web/ ./
ENV BACKEND_URL=http://127.0.0.1:8000
RUN npm run build

# Stage 2: Pure-GCP Cloud Run runtime (Python FastAPI + Next.js standalone)
FROM python:3.12-slim AS runtime
WORKDIR /app

# Install Node.js 22 runtime for Next.js standalone server + uv
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
    && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && pip install --no-cache-dir uv \
    && rm -rf /var/lib/apt/lists/*

COPY pyproject.toml uv.lock* ENGINEERING_PLAN.md ./
COPY config/ ./config/
COPY src/ ./src/
RUN uv sync --frozen --extra gcp || uv sync --extra gcp

COPY --from=web-builder /app/web/.next/standalone ./web/
COPY --from=web-builder /app/web/.next/static ./web/.next/static

COPY deploy/entrypoint.sh ./deploy/entrypoint.sh
RUN chmod +x ./deploy/entrypoint.sh

ENV PORT=8080
ENV BACKEND_URL=http://127.0.0.1:8000
EXPOSE 8080

ENTRYPOINT ["./deploy/entrypoint.sh"]
