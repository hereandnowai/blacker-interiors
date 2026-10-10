#!/usr/bin/env bash
# Source this to get a working local environment for the API and web app against the compose stack
# (Postgres, Valkey, Keycloak with the dev realm). Values are dev-only and match infra/compose/node-a/dev.env.example.
export LOG_LEVEL=info
export PLATFORM_BASE_DOMAIN=example.test EXTRA_PLATFORM_HOSTS=localhost
export DATABASE_URL_APP=postgresql://designos_app:dev-app-pw@127.0.0.1:55432/designos
export DATABASE_URL_PLATFORM=postgresql://designos_platform:dev-platform-pw@127.0.0.1:55432/designos
export DATABASE_URL_OWNER=postgresql://designos_owner:dev-owner-pw@127.0.0.1:55432/designos
export VALKEY_URL=redis://127.0.0.1:56379
export S3_ENDPOINT=http://127.0.0.1:58333 S3_BUCKET=designos S3_ACCESS_KEY_ID=dev S3_SECRET_ACCESS_KEY=dev
export KEYCLOAK_ISSUER=http://localhost:58080/realms/designos
export KEYCLOAK_JWKS_URI=http://127.0.0.1:58080/realms/designos/protocol/openid-connect/certs
export KEYCLOAK_ALLOWED_AZP=designos-web KEYCLOAK_CLIENT_ID=designos-web KEYCLOAK_CLIENT_SECRET=dev-web-client-secret
export PUBLIC_URL=http://localhost:3400 API_INTERNAL_URL=http://127.0.0.1:3401 API_PORT=3401
export SESSION_SECRET=ZGV2LW9ubHktc2Vzc2lvbi1zZWNyZXQtMzItYnl0ZXM=
# Map tiles: blank tiles from the mock provider, so development and the end-to-end tests never call a tile server.
export MAP_TILES_PROVIDER="${MAP_TILES_PROVIDER:-mock}"
# E-mail: the mock keeps messages in the worker's memory, so development and the end-to-end tests send nothing.
export EMAIL_PROVIDER="${EMAIL_PROVIDER:-mock}" EMAIL_FROM="${EMAIL_FROM:-no-reply@example.test}"
# Web push: the mock has no key, so no browser can subscribe; the screens still show the push choices.
export PUSH_PROVIDER="${PUSH_PROVIDER:-mock}"
# Photo-like renders (ADR-0013): the stand-in answers at once with a small picture, so development and the
# end-to-end tests need no Blender. For real renders on this machine set RENDER_PROVIDER=blender and BLENDER_BIN
# before starting (docs/runbooks/renders.md).
export RENDER_PROVIDER="${RENDER_PROVIDER:-mock}"
if [ -n "${BLENDER_BIN:-}" ]; then export BLENDER_BIN; fi
