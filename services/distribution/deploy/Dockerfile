FROM node:22-bookworm-slim

WORKDIR /app
# 镜像内保持与仓库一致的相对布局，使 ../../../packages/contracts 这类
# 相对 require 在开发机与容器内解析到同一位置。
COPY packages/contracts /app/packages/contracts
COPY services/distribution/package.json /app/services/distribution/package.json
COPY services/distribution/src /app/services/distribution/src

RUN mkdir -p /app/data /app/assets

ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/app/data \
    ASSET_DIR=/app/assets

WORKDIR /app/services/distribution
EXPOSE 8080
CMD ["node", "src/server.js"]
