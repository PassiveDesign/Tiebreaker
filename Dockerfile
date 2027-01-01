# Alpine is used for its SQLite, which has the fix for the WAL-reset bug.
ARG BASE=python:3.12.16-alpine3.24@sha256:c5ba3deef00c7758561a0f03c26f44f10589263d40e732b8748e0d1f38f6dd89
# Builds the web app. Only its static files are copied out.
ARG NODE=node:24.24.0-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6

FROM ${NODE} AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web ./
RUN npx vite build

FROM ${BASE} AS builder
WORKDIR /app
RUN pip install --no-cache-dir uv==0.14.0
ENV UV_PROJECT_ENVIRONMENT=/opt/venv \
    UV_PYTHON_DOWNLOADS=never \
    UV_LINK_MODE=copy
COPY pyproject.toml uv.lock /app/
RUN uv sync --locked --no-dev

FROM builder AS test
RUN uv sync --locked
COPY server /app/server
COPY web /app/web
COPY scripts /app/scripts
COPY tests /app/tests
# Read by the packaging tests.
COPY .env.example docker-compose.yml /app/
COPY unraid /app/unraid
COPY docker /app/docker
COPY README.md CHANGELOG.md LICENSE /app/
COPY docs /app/docs
ENV PATH="/opt/venv/bin:$PATH"

FROM ${BASE} AS runtime
WORKDIR /app
RUN apk add --no-cache su-exec=0.3-r0
COPY --from=builder /opt/venv /opt/venv
COPY server /app/server
COPY --from=web /web/dist /app/web/dist
COPY docker/entrypoint.sh /app/entrypoint.sh
ENV PATH="/opt/venv/bin:$PATH" \
    PYTHONPATH=/app/server \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1
LABEL org.opencontainers.image.source="https://github.com/PassiveDesign/Tiebreaker" \
      org.opencontainers.image.licenses="MIT"
EXPOSE 8486
VOLUME /config
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --start-interval=2s \
    CMD ["python", "-m", "tiebreaker.healthcheck"]
# Naming the shell avoids relying on an executable bit.
ENTRYPOINT ["/bin/sh", "/app/entrypoint.sh"]
