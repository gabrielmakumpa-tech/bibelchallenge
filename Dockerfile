FROM node:24-bookworm-slim
WORKDIR /app
COPY --chown=node:node package*.json ./
RUN npm ci --omit=dev
COPY --chown=node:node scripts ./scripts
COPY --chown=node:node web ./web
COPY --chown=node:node worker ./worker
COPY --chown=node:node server ./server
COPY --chown=node:node drizzle ./drizzle
RUN node scripts/build.mjs && mkdir -p /data && chown node:node /data
ENV HOST=0.0.0.0 PORT=3000 DATA_DIR=/data
USER node
EXPOSE 3000
CMD ["node", "server/start.mjs"]
