# Se construye desde la raíz del proyecto (necesita la carpeta database):
#   docker build -f api/Dockerfile .
FROM node:22-alpine AS build
WORKDIR /app
COPY api/package*.json ./
RUN npm install
COPY api/tsconfig.json ./
COPY api/src ./src
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production SQL_DIR=/app/database
COPY api/package*.json ./
RUN npm install --omit=dev
COPY --from=build /app/dist ./dist
COPY database ./database
EXPOSE 3000
CMD ["node", "dist/index.js"]
