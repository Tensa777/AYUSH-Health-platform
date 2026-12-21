FROM node:24-bookworm-slim

WORKDIR /app

ENV NODE_ENV=development
ENV HOST=0.0.0.0

COPY package*.json ./
RUN npm ci --ignore-scripts

COPY . .

RUN npm rebuild better-sqlite3

EXPOSE 5100 5101 5107 5108 5109 5110

CMD ["npm", "start"]
