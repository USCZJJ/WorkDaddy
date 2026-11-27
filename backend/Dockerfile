FROM node:22-bookworm-slim

WORKDIR /app
COPY backend/package.json ./package.json

RUN mkdir -p /app/data /app/assets
COPY backend/src ./src
COPY scripts/automation.js scripts/automation-packages.js scripts/automation-compatibility.js scripts/toast-options.js scripts/automation-model.js /scripts/

ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/app/data \
    ASSET_DIR=/app/assets

EXPOSE 8080
CMD ["node", "src/server.js"]
