FROM node:24-alpine
WORKDIR /lab
RUN mkdir /tasks && chown node:node /tasks
COPY --chmod=644 package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY --chmod=644 *.ts ./
USER node
CMD ["node", "server.ts"]
