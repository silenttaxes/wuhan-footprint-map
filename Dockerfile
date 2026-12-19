FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=4320 WUHAN_DATA_DIR=/data
COPY package.json server.mjs ./
COPY src ./src
COPY public ./public
RUN mkdir -p /data && chown -R node:node /data /app
USER node
VOLUME ["/data"]
EXPOSE 4320
HEALTHCHECK --interval=30s --timeout=4s --start-period=8s --retries=3 \
  CMD wget -q -O - http://127.0.0.1:4320/api/health >/dev/null || exit 1
CMD ["node", "server.mjs"]
