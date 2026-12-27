FROM node:22-alpine

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

COPY package*.json ./
RUN npm ci --omit=dev

COPY public ./public
COPY server ./server

RUN mkdir -p /app/data/uploads && chown -R node:node /app/data
USER node

EXPOSE 8080
CMD ["node", "server/index.js"]
