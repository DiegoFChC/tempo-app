FROM node:22-alpine

WORKDIR /app

ENV PORT=43871
ENV DATA_PATH=/data/tempo.json

COPY package.json ./
COPY server.js ./
COPY public ./public

RUN mkdir -p /data

EXPOSE 43871

CMD ["node", "server.js"]
