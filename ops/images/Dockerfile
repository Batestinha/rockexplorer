# syntax=docker/dockerfile:1.7
# Shared native toolchains are digest-bound build inputs. Runtime source and
# package dependencies belong entirely to Rockexplorer.
ARG NODE_IMAGE
ARG GEOSPATIAL_IMAGE
ARG NAVIGATION_IMAGE
FROM ${NODE_IMAGE} AS build
WORKDIR /workspace
COPY package.json package-lock.json tsconfig.backend.json tsconfig.processing.json ./
COPY packages/ packages/
COPY services/ services/
COPY scripts/ scripts/
COPY db/ db/
RUN npm ci --ignore-scripts --no-audit --no-fund \
 && npm run build:geography && npm run build -w @topomare/geography-land-worker \
 && node_modules/.bin/tsc -p tsconfig.processing.json

FROM ${NODE_IMAGE} AS api
WORKDIR /workspace
ENV NODE_ENV=production
COPY --from=build /workspace/package*.json ./
COPY --from=build /workspace/packages/ packages/
COPY --from=build /workspace/services/geography-api/ services/geography-api/
COPY --from=build /workspace/services/land-data-worker/package.json services/land-data-worker/package.json
RUN npm ci --ignore-scripts --omit=dev --no-audit --no-fund --workspace @topomare/rockexplorer-geography-api --include-workspace-root=false
COPY --from=build /workspace/db/ db/
ARG SOURCE_COMMIT
ARG SOURCE_TREE
LABEL org.opencontainers.image.revision=${SOURCE_COMMIT} de.topomare.source.tree=${SOURCE_TREE} de.topomare.rockexplorer.source-tree=${SOURCE_TREE}
USER 62014:62014
ENTRYPOINT ["node"]
CMD ["services/geography-api/dist/main.js"]

FROM ${GEOSPATIAL_IMAGE} AS operator
USER 0:0
# Retain only the pinned GIS/native toolchain from the foundation. Never use
# another application's scripts, node packages, database, or mutable volumes.
RUN rm -rf /workspace /app /src
WORKDIR /workspace
COPY --from=build /workspace/ /workspace/
ARG SOURCE_COMMIT
ARG SOURCE_TREE
LABEL org.opencontainers.image.revision=${SOURCE_COMMIT} de.topomare.source.tree=${SOURCE_TREE} de.topomare.rockexplorer.source-tree=${SOURCE_TREE}
USER 62014:62014
ENTRYPOINT ["node"]
CMD ["services/geography-api/dist/operator.js"]

FROM ${NAVIGATION_IMAGE} AS navigation
ARG SOURCE_COMMIT
ARG SOURCE_TREE
LABEL org.opencontainers.image.revision=${SOURCE_COMMIT} de.topomare.source.tree=${SOURCE_TREE} de.topomare.rockexplorer.source-tree=${SOURCE_TREE}
USER 62014:62014
ENTRYPOINT []
CMD ["valhalla_service","/graph/config.json","1"]
