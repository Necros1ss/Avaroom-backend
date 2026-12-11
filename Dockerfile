FROM node:22-alpine

WORKDIR /app

# Cài đặt package trước để tận dụng Docker cache layer
COPY package*.json ./
RUN npm ci --omit=dev

# Copy toàn bộ mã nguồn và phân quyền thư mục upload cho user node
COPY . .
RUN mkdir -p /app/uploads/rooms /app/uploads/chat && chown -R node:node /app

USER node
EXPOSE 3000

CMD ["node", "src/app.js"]
