# Dockerfile pour lancer les tests Playwright Ozeroute en conteneur
FROM node:20-bookworm

WORKDIR /app

COPY package*.json ./
RUN npm ci || npm install
RUN npx playwright install --with-deps chromium

COPY . .

ENV HEADLESS=true
ENV SLOW_MO=0
ENV BROWSER_CHANNEL=chromium
ENV NODE_ENV=test

CMD ["npm", "run", "audit:full"]
