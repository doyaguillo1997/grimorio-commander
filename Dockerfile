FROM node:22-slim
WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY --chown=node:node server.mjs ./
COPY --chown=node:node db ./db
COPY --chown=node:node lib ./lib
COPY --chown=node:node modules ./modules
COPY --chown=node:node public ./public

ENV NODE_ENV=production
ENV LISTEN_HOST=0.0.0.0
ENV PORT=8080
ENV STORE_BACKEND=firestore
ENV SERVICE_MODULES=store,player,admin

USER node

EXPOSE 8080

CMD ["node", "server.mjs"]
