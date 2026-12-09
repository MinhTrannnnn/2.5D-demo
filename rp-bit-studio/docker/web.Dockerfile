FROM node:22-bookworm-slim AS builder
WORKDIR /workspace/rp-bit-studio
COPY rp-bit-studio/package.json rp-bit-studio/package-lock.json ./
RUN npm ci --ignore-scripts
COPY rp-bit-studio/app ./app
COPY rp-bit-studio/components ./components
COPY rp-bit-studio/next.config.ts rp-bit-studio/tsconfig.json ./
COPY rp-bit-lab/src/model.ts rp-bit-lab/src/terrain.ts rp-bit-lab/src/rover.ts /workspace/rp-bit-lab/src/
ENV STUDIO_API_URL=http://api:8790 NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
COPY --from=builder --chown=node:node /workspace/rp-bit-studio/.next/standalone ./
COPY --from=builder --chown=node:node /workspace/rp-bit-studio/.next/static ./rp-bit-studio/.next/static
ENV HOSTNAME=0.0.0.0 PORT=3000 NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
USER node
EXPOSE 3000
CMD ["node","rp-bit-studio/server.js"]
