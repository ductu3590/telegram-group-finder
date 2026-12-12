# --- Bước 1: build giao diện tĩnh ---
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html guide.html vite.config.js ./
COPY src ./src
COPY public ./public
RUN npm run build

# --- Bước 2: chỉ phục vụ file tĩnh bằng Caddy (HTTPS tự động) ---
FROM caddy:2-alpine
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist /srv
