# =============================================================
# Rollup — image Node : interface + API + base SQLite
# Aucune dépendance npm : uniquement les modules intégrés à Node
# (node:http, node:sqlite). Rien à installer, rien à compiler.
# =============================================================
FROM node:26-alpine

LABEL org.opencontainers.image.title="Rollup" \
      org.opencontainers.image.description="Catalogue personnel de jeux de société" \
      org.opencontainers.image.source="https://github.com/Jeremyomns/Rollup"

ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data

WORKDIR /app

COPY package.json ./
COPY server/ ./server/
COPY index.html manifest.webmanifest ./
COPY css/    ./css/
COPY js/     ./js/
COPY assets/ ./assets/

# /data reçoit la base et les sauvegardes : sur le NAS, c'est le dossier docker/rollup/data.
RUN mkdir -p /data && chown node:node /data
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO /dev/null http://127.0.0.1:3000/healthz || exit 1

CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]
