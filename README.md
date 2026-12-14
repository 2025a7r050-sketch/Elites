# Elites Backend

Production-ready, horizontally scalable real-time group messaging backend for **Elites**.

## Architecture & Highlights

- **Runtime:** Node.js (v20+) + TypeScript (strict mode) + Express 5
- **Database:** PostgreSQL + Prisma ORM with normalized schema & composite pagination indexes
- **Real-Time:** Socket.IO + `@socket.io/redis-adapter` for multi-instance room synchronization
- **Mobile Client:** Expo / React Native Android & iOS app in [mobile/](mobile/README.md) with cloud `.apk` builds via GitHub Actions & EAS
- **Caching & Presence:** Redis (multi-tab socket presence tracking, ephemeral typing indicators, distributed rate limiting)
- **Media Storage:** Direct-to-S3/R2/MinIO presigned `PUT` (60s) and private presigned `GET` (300s) URLs with server-side `HeadObject` verification
- **Security:** Email + 6-digit OTP authentication (HMAC-SHA256 hashed in Redis with brute-force lockout & pluggable `EMAIL_PROVIDER`: `console`, `resend`, or `smtp`), Google Sign-In ID token verification (`google-auth-library`), short-lived JWT access tokens, rotating HTTP-only refresh tokens with reuse/replay detection, strict Zod validation, RBAC + IDOR enforcement, HTML sanitization, Helmet, CORS, and centralized error handling

## Project Structure

```text
src/
├── config/          # Env validation (Zod), Prisma DB, Redis, S3 clients
├── middleware/      # Auth, RBAC, Rate Limiter, Request ID, Validation, Error Handler
├── modules/
│   ├── auth/        # Registration, login, rotating refresh tokens, logout
│   ├── users/       # Paginated user search & Redis presence tracking
│   ├── groups/      # Group CRUD, RBAC member & role management
│   ├── messages/    # Cursor-paginated messages, creation, soft-delete
│   └── media/       # S3 presigned upload URLs & object verification
├── sockets/         # Socket.IO init, Redis adapter, JWT auth, event handlers
├── types/           # Express request augmentations
├── utils/           # Pino logger, AppError hierarchy, JWT, XSS sanitization
├── app.ts           # Express app composition
└── server.ts        # HTTP + Socket.IO server & graceful shutdown
```

## Quick Start

### 1. Local Infrastructure (Docker Compose)
```bash
cp .env.example .env
docker compose up -d postgres redis minio minio-init
```

### 2. Install & Migrate
```bash
npm install
npx prisma generate
npx prisma migrate dev --name init
npm run dev
```

### 3. Run Tests & Typecheck
```bash
npm run typecheck
npm test
npm run build
```

## REST API Endpoints

### Health
- `GET /health/live` — Liveness probe
- `GET /health/ready` — Readiness probe (PostgreSQL + Redis)

### Auth (`/api/v1/auth`, rate limited: 10 req/min/IP)
- `POST /api/v1/auth/otp/request` — Validate `email`, enforce resend cooldown, dispatch 6-digit OTP via `EMAIL_PROVIDER` (`console`, `resend`, or `smtp`)
- `POST /api/v1/auth/otp/verify` — Constant-time verify 6-digit OTP (`OTP_MAX_ATTEMPTS` lockout); returns `{ needsOnboarding: false, user, accessToken }` + HTTP-only refresh cookie, or `{ needsOnboarding: true, onboardingToken }` for new emails
- `POST /api/v1/auth/otp/complete-profile` — Create new user profile (`username`, `displayName`) from verified `onboardingToken` and issue tokens
- `POST /api/v1/auth/google` — Verify Google ID token (`{ idToken }`) against `GOOGLE_CLIENT_IDS`, link/create user (`201` new, `200` returning/linked), and issue JWT + HTTP-only refresh cookie
- `POST /api/v1/auth/refresh` — Rotate refresh token (detects reuse & revokes all sessions on replay)
- `POST /api/v1/auth/logout` — Revoke refresh token and clear cookie

### Users (`/api/v1/users`)
- `GET /api/v1/users/search?q=<query>&cursor=<uuid>&limit=20` — Cursor-paginated user search with live Redis presence

### Groups & RBAC (`/api/v1/groups`)
- `POST /api/v1/groups` — Create group (creator assigned `OWNER`) with optional `memberIds[]`
- `GET /api/v1/groups` — List authenticated user's groups sorted by most recent message timestamp
- `GET /api/v1/groups/:groupId` — Get group details & members (members only)
- `POST /api/v1/groups/:groupId/members` — Add members (`OWNER` / `ADMIN`)
- `DELETE /api/v1/groups/:groupId/members/:userId` — Remove member or self-leave (prevents removing last `OWNER`)
- `PATCH /api/v1/groups/:groupId/members/:userId/role` — Promote/demote member (`OWNER` only; prevents demoting last `OWNER`)

### Messages (`/api/v1/groups/:groupId/messages`)
- `GET /api/v1/groups/:groupId/messages?cursor=<messageId>&limit=50` — Reverse chronological cursor pagination
- `POST /api/v1/groups/:groupId/messages` — Send `TEXT`, `IMAGE`, or `VIDEO` message (also broadcasts via Socket.IO)
- `DELETE /api/v1/groups/:groupId/messages/:messageId` — Soft-delete message (sender, `ADMIN`, or `OWNER`)

### Media (`/api/v1/media`, rate limited: 20 req/min/user)
- `POST /api/v1/media/presign` — Generate 60s presigned `PUT` URL for `groups/{groupId}/{uuid}.{ext}` (10MB images, 100MB videos)

## Socket.IO Real-Time Protocol

Connect with `auth: { token: "<accessToken>" }`. Authenticated sockets auto-join `user:{userId}` and all `group:{groupId}` rooms.

- **Client -> Server:**
  - `message:send` (`{ groupId, type, content?, mediaKey?, thumbnailKey?, clientNonce? }`, ack callback returns `{ ok, data: { id, createdAt, message } }`; throttled at 30 msgs / 10s)
  - `message:delete` (`{ groupId, messageId }`, ack callback)
  - `typing:start` / `typing:stop` (`{ groupId }`, ephemeral Redis TTL, never stored in DB)
  - `group:member_added` / `group:member_removed` (RBAC-enforced socket actions with ack)
- **Server -> Client:**
  - `message:new`, `message:deleted`
  - `typing:start`, `typing:stop`
  - `group:member_added`, `group:member_removed`, `group:member_role_updated`
  - `presence:update` (`{ userId, isOnline, lastSeen }`)

## Email OTP Providers

Configure `EMAIL_PROVIDER` in `.env`:

- `console` (default): Logs the masked email and OTP code via Pino (`OTP_ECHO_IN_CONSOLE_MODE=true` also returns `devOtp` in the API response for non-dev environments).
- `resend`: Sends via `https://api.resend.com/emails`. Requires `RESEND_API_KEY` (and `EMAIL_FROM`, default `Elites <onboarding@resend.dev>`).
- `smtp`: Sends via Nodemailer over SMTP (e.g., Gmail App Password, Brevo, Mailtrap). Requires `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` (with `SMTP_PORT=587` and `SMTP_SECURE=false` by default).

## Google Sign-In

Configure `GOOGLE_CLIENT_IDS` in `.env` with a comma-separated list of allowed Google OAuth 2.0 Client IDs (Web, Android, and/or iOS audiences).

- When `GOOGLE_CLIENT_IDS` is empty or unset, `POST /api/v1/auth/google` returns `503 Service Unavailable`.
- Verified Google ID tokens (`email_verified === true`) sign in returning users (`200`), link existing Email+OTP accounts matching the verified email (`200`), or create a new user with a generated unique username (`201`).
- Attempting to sign in with an email already linked to a different `googleSub` returns `409 Conflict`.
