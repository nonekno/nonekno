# nonekno server + web app for cloud / NAS deployment.
# Encryption happens in the user's browser; this container only ever handles ciphertext.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
# --ignore-scripts: skips the Electron binary download (desktop only)
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    NONEKNO_DATA_DIR=/data \
    NONEKNO_LOCAL_ROOTS=/vaults
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force \
 && mkdir -p /data /vaults && chown node:node /data /vaults
COPY --from=build /app/dist ./dist
USER node
VOLUME ["/data", "/vaults"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8787/api/profiles >/dev/null || exit 1
CMD ["node", "dist/server/main.js"]
