# Alpine con solo Node: menos de la mitad que node:22-alpine, que trae npm y yarn.
FROM alpine:3.22

RUN apk add --no-cache nodejs

WORKDIR /app

ENV PORT=43871
ENV DATA_PATH=/data/tempo.json

COPY package.json server.js watch.js ./
COPY public ./public

RUN mkdir -p /data

EXPOSE 43871

CMD ["node", "watch.js"]
