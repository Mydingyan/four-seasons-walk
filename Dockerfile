FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY public ./public
COPY server ./server
ENV NODE_ENV=production HOST=0.0.0.0 PORT=18387
EXPOSE 18387
CMD ["node", "server/index.mjs"]
