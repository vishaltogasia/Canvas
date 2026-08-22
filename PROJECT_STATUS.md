# Project Status Report

Date: 2026-08-22

## 1. Project overview

This project is a local-first image editing application designed around a versioned, iterative editing workflow. The core idea is to allow a user to generate an image, isolate a region, and create a new derived image version without mutating the old history. The system is built to support immutable image lineage, region-based editing, and asynchronous AI processing.

The repository currently contains a working foundation for:

- a Next.js web application
- a TypeScript domain model and shared request types
- version tree logic for image histories
- Prisma-backed local metadata persistence
- local async job processing and image storage
- authentication and project-scoped access flows

## 2. Work completed so far

### 2.1 Project foundation and repo setup

Completed work:

- Initialized the monorepo structure with workspaces for the app and shared packages.
- Set up a TypeScript-based project layout.
- Added a local development config for the web app and support packages.
- Added Prisma schema and local SQLite-based metadata model.
- Included Redis + MinIO in the local docker setup for async job handling and object storage.

This gives the project a runnable foundation for local development without needing a cloud deployment.

### 2.2 Application scaffolding

Completed work:

- Created the Next.js app in the apps/web workspace.
- Added application routes for authentication, project management, generation, editing, image retrieval, and job status.
- Added basic login, register, logout, and Google auth route scaffolding.
- Added project listing and project detail pages.
- Confirmed the app is buildable and routable in production mode.

### 2.3 Shared domain and core logic

Completed work:

- Added shared request and domain types in packages/types.
- Added core image versioning logic in packages/image-core.
- Included tests for coordinate transformations and version-tree behavior.

Key logic covered:

- coordinate normalization and conversion
- image version lineage
- parent/child version relationships
- deterministic image-core behavior for testing

### 2.4 Data model and persistence strategy

Completed work:

- Designed the main domain entities:
  - User
  - Project
  - ImageVersion
  - Selection
  - EditJob
  - UsageEvent
- Chose SQLite + Prisma for local metadata storage.
- Kept generated image bytes out of the database, storing them in object storage instead.
- Documented the architectural direction that the database remains metadata-oriented while binary assets are handled by storage.

This matches the project requirement for immutable version chains and clean separation of metadata from image payloads.

### 2.5 Authentication and project access

Completed work:

- Added local auth support using password hashing and signed session cookies.
- Added project ownership and access boundaries.
- Added Google OAuth callback and login route scaffolding.
- Documented the required Google OAuth redirect URI for local development.

The app is designed to enforce:

- same-origin mutation checks
- user-scoped project access
- signed session validation
- verified Google email handling

### 2.6 Async generation and job pipeline

Completed work:

- Added infrastructure for asynchronous generation tasks.
- Added mock provider support for local development.
- Added a generation endpoint that returns a job ID immediately.
- Added job status and image retrieval API scaffolding.
- Added object-storage-compatible local image handling.

Current behavior:

- provider calls remain isolated from the web request path
- AI work runs asynchronously behind the app’s internal processing flow
- mock provider behavior is available as a safe local path

### 2.7 Local smoke test path

Completed work:

- Confirmed the local generation path works in an authenticated project context.
- Confirmed that the mock provider can generate a deterministic result asynchronously.
- Confirmed that generated images are persisted outside SQLite and retrieved via user-protected URLs.

This is a strong validation that the end-to-end architecture works for local development without using real external API credits.

## 3. Validation results

The project has been checked with the following commands and passed successfully:

- npm run typecheck
- npm test
- npm run build

### Test and build evidence

- Vitest: 2 test files passed, 5 tests passed
- TypeScript compile: passes with no errors
- Next.js production build: succeeds and generates all routes

### Runtime status

The app was started successfully and is available at:

- http://localhost:3001

This was necessary because port 3000 was already occupied by an existing process, so Next.js automatically selected the next free port.

## 4. Current project status

Overall status: working and buildable.

### Completed foundations

- project structure established
- app scaffolded and compiling
- auth routes present
- local DB schema defined
- version tree logic implemented and tested
- image generation pipeline structured
- async job framework in place
- local mock-provider flow working

### Current state

The repository is in a healthy state for continued feature development. The project is not yet complete as a full production-grade image editor, but the essential architecture and core local runtime are in place.

### Known risks and maturity notes

- The Reve provider contract still needs verification against live API documentation before production integration.
- Locality and preservation cannot be assumed from prompts alone; selection masks and preservation rules are essential.
- Canvas coordinates must be converted back to source-image pixels before persistence.
- AI work must remain asynchronous to keep the editor responsive.
- Some features remain in the design/implementation roadmap rather than fully shipped.

## 5. Roadmap and next steps

The documented roadmap still includes:

1. Authentication and project ownership hardening
2. Async generation with provider abstraction and real provider integration
3. Canvas editing, selection, and coordinate transforms
4. Localized editing with compact edit-planning logic
5. Version history and branching behavior
6. Realtime job updates and export workflows
7. Accessibility, rate limiting, observability, and acceptance testing

## 6. Final assessment

The project has reached a solid MVP foundation stage. The essential architecture is present, the codebase builds cleanly, the tests pass, and the app runs locally. The remaining work is primarily feature completion and provider hardening rather than basic infrastructure repair.

This is a good point to continue into the next implementation milestone with confidence that the foundation is stable.
