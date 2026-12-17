# syntax=docker/dockerfile:1
# Local Docker image for HelloMaal (Stage 0). It mirrors Render's build:
# install, then the client build; migrations run when the container starts
# because the database only exists at run time. Not used by Render.
FROM node:22-bookworm-slim

WORKDIR /app
ENV NODE_ENV=development

# Root dependencies first so Docker caches them between code changes.
COPY package.json package-lock.json ./
# An optional build secret "extra_ca" lets networks with a TLS-inspecting proxy
# trust its certificate. Docker Desktop on a Mac needs nothing extra.
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    npm ci --ignore-scripts --no-audit --no-fund && test -d node_modules/express

COPY client/package.json client/package-lock.json ./client/
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    cd client && npm ci --ignore-scripts --no-audit --no-fund && test -x node_modules/.bin/vite

COPY . .
# Same client build Render runs (writes public/app/ and route-manifest.json).
RUN cd client && npm run build

# Run as the image's unprivileged "node" user, not root (Aikido). It owns /app
# because start.sh seeds and writes local files at run time.
RUN chown -R node:node /app
USER node

EXPOSE 3000
CMD ["sh", "docker/start.sh"]
