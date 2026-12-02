# PlanWise frontend image (static build served by nginx). Build context: Code/frontend.
#   docker build -t planwise-frontend Code/frontend
# VITE_API_BASE_URL is baked in at build time. The default /api/v1 is same-origin: the reverse proxy
# in deploy/ forwards /api/ to the backend.

FROM node:26.13.1-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG VITE_API_BASE_URL=/api/v1
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
RUN npm run build

FROM nginx:1.29-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
