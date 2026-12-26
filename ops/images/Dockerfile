# syntax=docker/dockerfile:1.7
# Shared native toolchains are digest-bound build inputs. Runtime source and
# package dependencies belong entirely to Rockexplorer.
ARG NODE_IMAGE
ARG GEOSPATIAL_IMAGE
ARG NAVIGATION_IMAGE
ARG POSTGRES_TOOLS_IMAGE
FROM ${POSTGRES_TOOLS_IMAGE} AS postgres-tools
USER 0:0
RUN mkdir -p /geography-pg-tools/bin /geography-pg-tools/lib \
 && cp /usr/lib/postgresql/17/bin/pg_dump /usr/lib/postgresql/17/bin/pg_restore /geography-pg-tools/bin/ \
 && ldd /geography-pg-tools/bin/pg_dump /geography-pg-tools/bin/pg_restore | awk '/=> \// {print $3}' | sort -u > /tmp/pg-tool-libraries \
 && while read -r library; do case "$library" in */libc.so.6|*/libm.so.6|*/libpthread.so.0|*/libdl.so.2) ;; *) cp -L "$library" /geography-pg-tools/lib/ ;; esac; done < /tmp/pg-tool-libraries

FROM ${NODE_IMAGE} AS build
WORKDIR /workspace
COPY package.json package-lock.json tsconfig.backend.json tsconfig.processing.json ./
COPY packages/ packages/
COPY services/ services/
COPY scripts/ scripts/
COPY db/ db/
# Vendored Platform packages are lockfile `file:` dependencies of the workspace.
COPY vendor/ vendor/
RUN npm ci --ignore-scripts --no-audit --no-fund \
 && npm run build:geography && npm run build -w @topomare/geography-land-worker \
 && node_modules/.bin/tsc -p tsconfig.processing.json \
 && chmod -R a+rX /workspace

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
RUN node --check services/geography-api/dist/catalog-supervisor.js
ENTRYPOINT ["node"]
CMD ["services/geography-api/dist/catalog-supervisor.js"]

FROM ${GEOSPATIAL_IMAGE} AS operator
# The foundation runs RUN steps through `conda run`, which re-activates its env
# and its PATH; the runtime (exec-form ENTRYPOINT) does not, so build checks
# use a plain shell to see what the services will see.
SHELL ["/bin/sh", "-c"]
USER 0:0
# Retain only the pinned GIS/native toolchain from the foundation. Never use
# another application's scripts, node packages, database, or mutable volumes.
RUN rm -rf /workspace /app /src
WORKDIR /workspace
COPY --from=build /workspace/ /workspace/
COPY --from=postgres-tools /geography-pg-tools/ /opt/rockexplorer-postgres/
COPY --chmod=0555 ops/images/postgres-tool /usr/local/bin/pg_dump
COPY --chmod=0555 ops/images/postgres-tool /usr/local/bin/pg_restore
# The foundation's PATH puts its conda env (with a newer libpq client) first;
# recovery spawns pg_dump/pg_restore by name and must get the server's major.
ENV PATH=/usr/local/bin:${PATH}
RUN pg_dump --version | grep -q '(PostgreSQL) 17\.' && pg_restore --version | grep -q '(PostgreSQL) 17\.'
ARG SOURCE_COMMIT
ARG SOURCE_TREE
LABEL org.opencontainers.image.revision=${SOURCE_COMMIT} de.topomare.source.tree=${SOURCE_TREE} de.topomare.rockexplorer.source-tree=${SOURCE_TREE}
USER 62014:62014
RUN node --check services/geography-api/dist/operator.js \
 && node --check services/geography-api/dist/processor.js \
 && node --check services/land-data-worker/dist/main.js
ENTRYPOINT ["node"]
CMD ["services/geography-api/dist/operator.js"]

FROM ${NAVIGATION_IMAGE} AS navigation
COPY ops/images/serve-walking.py /usr/local/lib/serve-walking.py
USER root
RUN python3 -c "import json; p='/graph/config.json'; c=json.load(open(p)); c['loki']['actions']=list(dict.fromkeys([*c['loki']['actions'],'trace_attributes'])); open(p,'w').write(json.dumps(c))"
ARG SOURCE_COMMIT
ARG SOURCE_TREE
LABEL org.opencontainers.image.revision=${SOURCE_COMMIT} de.topomare.source.tree=${SOURCE_TREE} de.topomare.rockexplorer.source-tree=${SOURCE_TREE}
USER 62014:62014
ENTRYPOINT []
CMD ["valhalla_service","/graph/config.json","1"]
