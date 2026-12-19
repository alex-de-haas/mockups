ARG NODE_IMAGE=node:24.19.0-bookworm-slim
ARG RUST_IMAGE=rust:1.100.1-bookworm
ARG RUNTIME_IMAGE=debian:bookworm-slim

FROM ${NODE_IMAGE} AS ui
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY index.html style.css client.tsx tsconfig.json vite.config.ts ./
COPY web/ ./web/
COPY assets/icon.svg ./assets/icon.svg
RUN npm run build

FROM ${RUST_IMAGE} AS server
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY src/ ./src/
COPY example/ ./example/
RUN cargo build --locked --release --bin mockups && strip target/release/mockups

FROM ${RUNTIME_IMAGE}
LABEL org.opencontainers.image.source="https://github.com/alex-de-haas/mockups" \
      org.opencontainers.image.title="Mockups" \
      org.opencontainers.image.description="Review interactive prototypes and their versions in Hosty." \
      org.opencontainers.image.licenses="MIT"
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl util-linux \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o 10001 -g 10001 /app/data
WORKDIR /app
COPY --from=server /build/target/release/mockups /usr/local/bin/mockups
COPY --from=ui /build/dist ./dist/
COPY LICENSE ./
COPY scripts/entrypoint.sh /usr/local/bin/entrypoint.sh
ENV HOSTY_APP_DATA_DIR=/app/data
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=15s --retries=3 CMD ["curl", "-fsS", "http://127.0.0.1:3000/healthz"]
ENTRYPOINT ["sh", "/usr/local/bin/entrypoint.sh"]
