ARG BUN_IMAGE=oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18

# Stage 1: the gates. An image exists only for a commit whose gates passed inside this build.
FROM ${BUN_IMAGE} AS verify
RUN apt-get update && apt-get install -y --no-install-recommends git procps && rm -rf /var/lib/apt/lists/*
WORKDIR /app
RUN chown bun:bun /app
USER bun
COPY --chown=bun:bun package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY --chown=bun:bun . .
RUN test -f models/multilingual-e5-small/model.onnx || bun scripts/prepare-memory-model.ts
RUN bun run gates
RUN mkdir -p /tmp/prod && cp package.json bun.lock /tmp/prod/ && cd /tmp/prod && bun install --frozen-lockfile --production

# Stage 2: the server. No shell tools beyond the base image; the sandbox runs this same program.
FROM ${BUN_IMAGE} AS runtime
ARG QOOPIA_GIT_SHA=unknown
WORKDIR /app
COPY --from=verify /tmp/prod/node_modules ./node_modules
COPY --from=verify /app/package.json ./package.json
COPY --from=verify /app/src ./src
COPY --from=verify /app/models ./models
RUN echo "{\"version\":\"6.0.1\",\"sha\":\"${QOOPIA_GIT_SHA}\"}" > /app/release.json
ENV QOOPIA_DATA_DIR=/data QOOPIA_HOST=0.0.0.0 QOOPIA_MODELS=/app/models QOOPIA_SOCKET=/data/qoopia.sock
LABEL org.opencontainers.image.title="Qoopia" org.opencontainers.image.version="6.0.1" org.opencontainers.image.revision="${QOOPIA_GIT_SHA}" \
  org.opencontainers.image.source="https://github.com/qoopia/qoopia-source" org.opencontainers.image.licenses="MIT"
USER bun
EXPOSE 3738 3739
HEALTHCHECK --interval=30s --timeout=5s CMD ["bun", "-e", "fetch('http://127.0.0.1:3738/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["bun", "src/main.ts", "serve"]
