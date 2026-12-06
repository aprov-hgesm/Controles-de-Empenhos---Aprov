# Isolated publisher; reuse the existing project's Node 24 base, no Next.js or npm dependencies.
FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080
COPY --chown=node:node ops/consulta-drive/server.mjs ops/consulta-drive/job.mjs ops/consulta-drive/drive.mjs ops/consulta-drive/inbox-drive.mjs ops/consulta-drive/projection-adapter.mjs ops/consulta-drive/pilot.mjs ops/consulta-drive/consent.mjs ops/consulta-drive/consent-server.mjs ./ops/consulta-drive/
COPY --chown=node:node tests/consulta-drive/w01-v1.json ./tests/consulta-drive/w01-v1.json
COPY --chown=node:node lib/server/consulta-drive/projection.ts lib/server/consulta-drive/consentBridge.mjs lib/server/consulta-drive/realContract.mjs ./lib/server/consulta-drive/
COPY --chown=node:node lib/server/cloudRunServiceIdentity.mjs ./lib/server/
USER node
EXPOSE 8080
# No credentials, enable flag or production scheduler included.
CMD ["node", "ops/consulta-drive/server.mjs"]
