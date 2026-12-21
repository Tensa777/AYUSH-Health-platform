# AYUSH Health Platform — Central Integrator

Central integration layer for independent AYUSH healthcare services.

## Architecture

- API Gateway
- Shared Platform: authentication, identity, consent and RBAC
- Common Clinical Service
- Longitudinal Record Service
- Event Bus
- Integrations: OCR, voice and external APIs
- Optional WhatsApp Gateway

## Independent AYUSH Services

- Ayurveda
- Yoga & Naturopathy
- Siddha
- Unani

Domain-specific clinical modules are maintained separately.
External services communicate through configured API endpoints.

## Repository Structure

    backend/
    frontend/
    database/
    scripts/
    .github/workflows/
    Dockerfile
    docker-compose.yml

The frontend directory contains retained shared components.
A standalone Integrator frontend is not currently configured.

## Local Setup

Requires Node.js 24 and npm.

    npm ci --ignore-scripts
    npm rebuild better-sqlite3
    cp .env.example .env
    npm run check
    npm start

Replace the placeholder secret before starting.

## Docker Setup

    docker compose config
    docker compose up -d --build

Docker gateway: http://127.0.0.1:5280

## Health Endpoints

- /health
- /v1/health

Central health remains available when external AYUSH
services are offline.

## Database Architecture

Central services currently use separate SQLite databases.
PostgreSQL/Supabase integration code is retained for
cross-platform identity, consent and longitudinal references.

Existing clinical databases remain service-owned.

## CI

GitHub Actions validates source code, builds the Docker
image, checks central service health and tests basic
authentication enforcement.

## Validation Status

- Source syntax validation passed.
- Isolated central runtime test passed.
- External service outage isolation passed.
- Unauthorized domain requests rejected.
- Internal gateway routes blocked.

## Pending Integration

- Verify authenticated communication with all four services.
- Validate API contracts and service-specific authentication.
- Generalize remaining Ayurveda-specific integration logic.
- Validate Supabase identity and consent synchronization.
- Verify consent-authorized longitudinal record sharing.
- Execute Docker CI on GitHub Actions.
- Configure production deployment.

This branch is an integration foundation, not a
production-ready healthcare deployment.
