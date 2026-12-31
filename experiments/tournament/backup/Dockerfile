# SPDX-License-Identifier: AGPL-3.0-only
# The small apps' backup (../README.md, "Backup"): the same base as the server,
# with bash, rclone (MIT) and age (BSD-3-Clause) from Alpine.
ARG NODE_IMAGE=node:24.22.0-alpine
FROM ${NODE_IMAGE}
RUN apk add --no-cache bash rclone age && rclone version | head -n 1 && age --version
COPY backup.sh /usr/local/bin/apps-backup
RUN chmod 0755 /usr/local/bin/apps-backup && mkdir /data /out && chown node:node /data /out
USER node
CMD ["apps-backup", "nightly"]
