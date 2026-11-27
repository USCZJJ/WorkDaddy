FROM node:22-bookworm-slim

WORKDIR /app
COPY package.json ./

RUN mkdir -p /app/data /app/assets
COPY src ./src

ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/app/data \
    ASSET_DIR=/app/assets

EXPOSE 8080
CMD ["node", "src/server.js"]
