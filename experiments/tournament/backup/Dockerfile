# SPDX-License-Identifier: AGPL-3.0-only
# The small apps' backup (../README.md, "Backup"): Node only, no dependencies.
ARG NODE_IMAGE=node:24.22.0-alpine
FROM ${NODE_IMAGE}
COPY backup.mjs /app/
ENTRYPOINT ["node", "/app/backup.mjs"]
CMD ["nightly"]
