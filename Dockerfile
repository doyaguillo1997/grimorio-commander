FROM node:22-slim
WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY server.mjs ./
COPY db ./db
COPY public ./public

ENV NODE_ENV=production
ENV LISTEN_HOST=0.0.0.0
ENV PORT=8080
ENV STORE_BACKEND=firestore

EXPOSE 8080

CMD ["node", "server.mjs"]
