# Canvas

Localized, iterative image editing: generate an image, select one part, and create a new version without mutating its history.

## Phase 1 status

The repository now has a minimal runnable foundation:

- Next.js and TypeScript web app in `apps/web`
- Shared request and domain types in `packages/types`
- Version-tree logic and tests in `packages/image-core`
- Prisma schema in `prisma/schema.prisma`
- Local Redis and MinIO services in `docker-compose.yml`

The schema intentionally contains only the required core models: `User`, `Project`, `ImageVersion`, `Selection`, `EditJob`, and `UsageEvent`. SQLite stores metadata and version relationships locally; image bytes live in object storage, never in the database.

## Lightweight runtime architecture

- **SQLite + Prisma:** fast local reads, zero database server, transactions for immutable version creation.
- **Redis + BullMQ:** only for asynchronous AI work; it keeps provider calls out of HTTP requests.
- **Image storage:** local filesystem adapter during development, then S3-compatible storage such as Cloudflare R2 in production.
- **Delivery:** immutable WebP previews and thumbnails behind a CDN; signed URLs protect originals.
- **Image processing:** one canonical master plus Sharp-generated preview, thumbnail, and PNG mask derivatives.

SQLite is the right first database while the app is single-instance. When cloud deployment needs multiple application instances, move metadata to a managed relational database or a compatible SQLite service without changing the domain model. Do not store generated image binaries in SQLite.

## Run locally

```powershell
npm install
Copy-Item .env.example .env
npm run db:push
docker compose up -d
npm run dev
```

Open `http://localhost:3000`. Use `npm run typecheck`, `npm test`, and `npm run build` for validation.

## Architecture plan

1. Authentication and project ownership. The local slice provides bcrypt password hashes, signed HTTP-only sessions, same-origin mutation checks, and user-scoped project access.
2. Async generation with a provider interface, mock provider, and protected local object storage. The local mock provider now works end to end; BullMQ and the Reve adapter come next.
3. Canvas, coordinate transforms, region selection, brush masks, and responsive editor state.
4. Localized editing with a compact edit planner and immutable child versions.
5. History, branching, before/after comparison, realtime job events, and export.
6. Accessibility, error recovery, rate limits, observability, and Playwright acceptance coverage.

Provider calls remain behind `packages/ai-provider`; the browser receives normalized internal types only. Set `IMAGE_PROVIDER=mock` for local development. Set `IMAGE_PROVIDER=flux-fill` when you want to use the Black Forest Labs FLUX.1-dev and FLUX.1-Fill-dev Hugging Face Spaces through `@gradio/client`, and provide `HF_TOKEN` or `HUGGINGFACE_API_TOKEN`. The mock provider remains the no-token and final provider-error fallback for local development.
Set `IMAGE_PROVIDER=pollinations` to use Pollinations for keyless generation and combined-prompt edit regeneration. When no provider is explicitly selected, generation tries Pollinations, then the HF FLUX Space, then mock; edits try Pollinations combined-prompt regeneration, then the HF FLUX Space mask edit, then mock.
Note clearly: Pollinations "editing" is prompt-based regeneration, not true mask-constrained inpainting. FLUX Fill (used only as fallback) is true mask-based editing.
## Google sign-in setup

Create a Google OAuth web client and add this authorized redirect URI:

```text
http://localhost:3000/api/auth/google/callback
```

Put the real client values in `.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`; the example placeholders will not work. Keep `AUTH_SECRET` at least 32 characters long. For another local port, set `APP_URL` to that port and use the matching callback URI in Google Cloud Console. The callback validates a short-lived HTTP-only state cookie, accepts only verified Google email addresses, and creates the same signed Canvas session used by password login.

## Main risks

- FLUX.1 Fill requires a valid Hugging Face token and the correct inpainting mask contract; verify the live payload format before production use.
- Locality and preservation cannot be assumed from prompts alone; masks and explicit preservation policy are required.
- Canvas coordinates must always be converted back to source-image pixels before persistence.
- AI work must stay asynchronous so the editor remains interactive.

## Generation smoke test

The local generation path is available in an authenticated project workspace. It accepts a prompt, returns a job ID immediately, processes a deterministic mock image asynchronously, saves it outside SQLite, and exposes the result through a user-protected image URL. This avoids API credits while the editor and provider contract are being verified.
