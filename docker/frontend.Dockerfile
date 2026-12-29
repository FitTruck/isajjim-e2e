# syntax=docker/dockerfile:1.7
# Builds either Expo web bundle (build context = the app repository).
# Metro's transform cache from an earlier build. Empty here; CI replaces this stage with
# a published one (compose.metro.yaml), so that only changed files are transformed again.
FROM scratch AS metro-cache

FROM node:22-bookworm-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY . .
ARG BACKEND_DOMAIN
# Expo reads EXPO_PUBLIC_* at build time; an explicit value wins over .env files.
ENV EXPO_PUBLIC_BACKEND_DOMAIN=${BACKEND_DOMAIN}
COPY --from=metro-cache / /tmp/metro-cache/
RUN test -n "$EXPO_PUBLIC_BACKEND_DOMAIN" && npx expo export -p web --output-dir /web

# What CI publishes for later builds (scripts/images.sh).
FROM scratch AS metro-export
COPY --from=build /tmp/metro-cache /

FROM nginx:1.27-alpine
ENV WEB_PORT=8081
# Single-page app: unknown paths (/upload, /oauth2/callback, ...) serve index.html.
COPY <<'EOF' /etc/nginx/templates/default.conf.template
server {
    listen ${WEB_PORT};
    root /usr/share/nginx/html;
    location / {
        try_files $uri $uri.html $uri/ /index.html;
    }
}
EOF
COPY --from=build /web /usr/share/nginx/html
