# syntax=docker/dockerfile:1.7
# Builds the Isajjim-Frontend web bundle (build context = the frontend repository).
FROM node:22-bookworm-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY . .
ARG BACKEND_DOMAIN
# Expo reads EXPO_PUBLIC_* at build time; an explicit value wins over .env files.
ENV EXPO_PUBLIC_BACKEND_DOMAIN=${BACKEND_DOMAIN}
RUN test -n "$EXPO_PUBLIC_BACKEND_DOMAIN" && npx expo export -p web --output-dir /web

FROM nginx:1.27-alpine
# Single-page app: unknown paths (/upload, /oauth2/callback, ...) serve index.html.
COPY <<'EOF' /etc/nginx/conf.d/default.conf
server {
    listen 8081;
    root /usr/share/nginx/html;
    location / {
        try_files $uri $uri.html $uri/ /index.html;
    }
}
EOF
COPY --from=build /web /usr/share/nginx/html
