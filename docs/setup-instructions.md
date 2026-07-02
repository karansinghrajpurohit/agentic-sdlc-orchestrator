# URL Shortener — Complete Documentation

---

## Overview

A self-hosted URL shortener built on Express.js and SQLite. It generates base62 short codes, tracks click analytics, enforces TTLs, and exposes a REST API with per-IP rate limiting. No external database or cache infrastructure is required — everything runs in a single process with an embedded SQLite file and an in-memory LRU cache.

**Decision-makers:** One Node.js process, zero external dependencies, ships with analytics and a management token pattern for ownership. Suitable for internal tooling, staging environments, or lightweight production use behind a reverse proxy.

**Engineers:** See [Architecture](#architecture), [API Reference](#api-reference), and [Configuration](#configuration) below.

---

## Prerequisites

Ensure the following are installed and available in your `PATH` before proceeding.

| Requirement | Minimum Version | Verify |
|---|---|---|
| Node.js | 18.x LTS | `node --version` |
| npm | 9.x | `npm --version` |
| Git | Any modern version | `git --version` |
| Unix-like OS or WSL | — | macOS, Linux, Windows WSL2 |

> **Note:** Windows native (cmd/PowerShell) is not tested. WSL2 is recommended on Windows.

`better-sqlite3` compiles a native addon. You need build tools:

- **macOS:** Xcode Command Line Tools — `xcode-select --install`
- **Ubuntu/Debian:** `sudo apt-get install -y build-essential python3`
- **RHEL/CentOS:** `sudo yum groupinstall "Development Tools" && sudo yum install python3`

---

## Install

### 1. Clone the repository

git clone https://github.com/your-org/url-shortener.git
cd url-shortener
### 2. Install dependencies

```bash
npm install
```

This installs all runtime and development dependencies, including `better-sqlite3` (compiled native module), `express`, `zod`, `winston`, and `express-rate-limit`.

If the native build for `better-sqlite3` fails, ensure your build tools (step above) are installed and retry:

```bash
npm rebuild better-sqlite3
```

### 3. Verify the installation

```bash
node --version   # must be >= 18.0.0
npm ls --depth=0 # should list top-level packages without errors
```

---

## Configure

Configuration is entirely environment-variable driven. Copy the example file and edit it:

```bash
cp .env.example .env
```

Open `.env` in your editor and set the following variables:

```dotenv
# ─── Server ────────────────────────────────────────────────────────────────────
PORT=3000
# The externally reachable base URL used when constructing short URLs in responses.
# Trailing slash is optional; it will be normalized.
BASE_URL=http://localhost:3000

# ─── Database ──────────────────────────────────────────────────────────────────
# Absolute or relative path to the SQLite file.
# The directory must exist and be writable by the process.
DB_PATH=./data/urlshortener.db

# ─── Cache ─────────────────────────────────────────────────────────────────────
# Maximum number of entries in the in-memory LRU cache.
# Default is 10000. Lower this if you are memory-constrained.
CACHE_MAX_ENTRIES=10000

# ─── Short Codes ───────────────────────────────────────────────────────────────
# Length of generated short codes (characters). Default: 7
SHORT_CODE_LENGTH=7
# Maximum allowed length for user-supplied custom aliases
CUSTOM_ALIAS_MAX_LENGTH=32

# ─── TTL ───────────────────────────────────────────────────────────────────────
# Default TTL in seconds applied when the client does not supply one.
# 0 = never expires.
DEFAULT_TTL_SECONDS=0

# ─── Rate Limiting ─────────────────────────────────────────────────────────────
# Requests per minute per IP for POST /shorten
RATE_LIMIT_SHORTEN=20
# Requests per minute per IP for GET /:code (redirect)
RATE_LIMIT_REDIRECT=200

# ─── CORS ──────────────────────────────────────────────────────────────────────
# Comma-separated list of allowed origins, or * to allow all.
CORS_ORIGINS=*

# ─── Logging ───────────────────────────────────────────────────────────────────
# winston log level: error | warn | info | http | debug
LOG_LEVEL=info
# Set to "true" to emit pretty-printed logs (development). Default: false (JSON)
LOG_PRETTY=false

# ─── Redirect Mode ─────────────────────────────────────────────────────────────
# Default redirect status code: 302 (default) or 301
# Individual requests can override this with ?permanent=true
DEFAULT_REDIRECT_STATUS=302
```

### Create the data directory

```bash
mkdir -p data
```

The SQLite file and WAL journal will be created here on first start. This directory should be excluded from version control:

```bash
echo "data/" >> .gitignore
```

### Environment validation

The application validates required variables at startup and exits with a descriptive error if any are missing or malformed. You do not need to run a separate validation step.

---

## Run

### Development (auto-reload on file changes)

```bash
npm run dev
```

This uses `nodemon` to watch source files. Structured logs are written to stdout. The server will print its listening address when ready.

Expected output:

```
{"level":"info","message":"Database migrations complete","timestamp":"2024-01-15T10:00:00.000Z"}
{"level":"info","message":"Server listening","port":3000,"baseUrl":"http://localhost:3000","timestamp":"2024-01-15T10:00:00.001Z"}
```

### Production

```bash
npm start
```

This runs the compiled entry point directly without a file watcher. For production deployments, run behind a process manager:

```bash
# Using PM2
npm install -g pm2
pm2 start npm --name url-shortener -- start
pm2 save
pm2 startup   # follow the printed instructions to persist across reboots
```

### Verify the service is up

```bash
# Liveness probe
curl -i http://localhost:3000/health

# Readiness probe (checks SQLite connectivity + cache)
curl -i http://localhost:3000/ready
```

Both should return `HTTP/1.1 200 OK` with a JSON body before you send traffic.

---

## Architecture

```
HTTP Request
     │
     ▼
MiddlewareLayer
  ├── CORS headers
  ├── JSON body parser
  ├── Correlation ID injection (winston)
  ├── RateLimitMiddleware (per-endpoint sliding window)
  └── Global error handler
     │
     ▼
RouterLayer
  ├── POST /shorten         → UrlService
  ├── GET  /:code           → UrlService → InMemoryCache → UrlRepository
  ├── GET  /:code/info      → UrlService → UrlRepository
  ├── DELETE /:code         → UrlService → UrlRepository + InMemoryCache eviction
  ├── GET  /:code/analytics → AnalyticsService → ClickRepository
  ├── GET  /health
  ├── GET  /ready
  └── GET  /docs
     │
     ├── UrlService
     │    ├── ValidationSchemas (Zod)
     │    ├── ShortCodeGenerator (base62, collision retry)
     │    ├── InMemoryCache (LRU, 10k entries, per-entry TTL)
     │    └── UrlRepository (better-sqlite3, WAL mode)
     │
     ├── AnalyticsService
     │    └── ClickRepository (aggregation queries)
     │
     └── DatabaseMigrations (idempotent, runs on startup)
```

**Data flow for redirect (hot path):**

1. `GET /:code` arrives; rate limit checked.
2. `UrlService` checks `InMemoryCache` — cache hit returns immediately.
3. On cache miss, `UrlRepository` queries SQLite; result is written back to cache.
4. TTL is checked; if expired, `404` is returned and the entry is invalidated.
5. Click event is enqueued and written to the `clicks` table **asynchronously** (does not block the redirect response).
6. `302` (or `301` if `?permanent=true`) is returned to the client.

---

## API Reference

All endpoints accept and return `application/json` unless otherwise noted. Error responses always use the following envelope:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Human-readable description",
    "correlationId": "req-a1b2c3d4"
  }
}
```

---

### POST /shorten

Create a shortened URL. Returns a short URL and a management token. **Store the management token** — it is not recoverable.

**Rate limit:** 20 requests per minute per IP.

**Request**

```
POST /shorten
Content-Type: application/json
```

| Field | Type | Required | Description |
|---|---|---|---|
| `url` | string (URL) | Yes | The original URL to shorten. Must be a valid http/https URL. |
| `alias` | string | No | Custom alias (alphanumeric + hyphens, max 32 chars). Must be unique. |
| `ttl` | integer | No | Time-to-live in seconds. `0` or omitted = never expires. |

**Request example**

```json
{
  "url": "https://www.example.com/very/long/path?query=value&another=param",
  "alias": "my-link",
  "ttl": 86400
}
```

**Response — 201 Created**

| Field | Type | Description |
|---|---|---|
| `shortUrl` | string | The fully qualified short URL. |
| `code` | string | The short code portion only. |
| `managementToken` | string | Bearer token for info, analytics, and delete operations. |
| `expiresAt` | string (ISO 8601) or `null` | Expiry timestamp, or `null` if no TTL. |
| `createdAt` | string (ISO 8601) | Creation timestamp. |

```json
{
  "shortUrl": "http://localhost:3000/my-link",
  "code": "my-link",
  "managementToken": "tok_7f3a9c2e1d84b650af29e4c73812fd05",
  "expiresAt": "2024-01-16T10:00:00.000Z",
  "createdAt": "2024-01-15T10:00:00.000Z"
}
```

**Response — 409 Conflict** (alias already taken)

```json
{
  "error": {
    "code": "ALIAS_CONFLICT",
    "message": "The alias 'my-link' is already in use.",
    "correlationId": "req-e5f6a7b8"
  }
}
```

**Response — 422 Unprocessable Entity** (validation failure)

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "url: Invalid URL format",
    "correlationId": "req-c9d0e1f2"
  }
}
```

---

### GET /:code

Redirect to the original URL.

**Rate limit:** 200 requests per minute per IP.

**Request**

```
GET /my-link
```

| Query param | Type | Description |
|---|---|---|
| `permanent` | boolean | Set to `true` to receive a `301` instead of the default `302`. |

**Response — 302 Found** (default)

```
HTTP/1.1 302 Found
Location: https://www.example.com/very/long/path?query=value&another=param
```

**Response — 301 Moved Permanently** (with `?permanent=true`)

```
HTTP/1.1 301 Moved Permanently
Location: https://www.example.com/very/long/path?query=value&another=param
```

**Response — 404 Not Found**

```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "Short URL not found or has expired.",
    "correlationId": "req-d3e4f5a6"
  }
}
```

---

### GET /:code/info

Retrieve metadata for a short URL. Requires the management token issued at creation.

**Request**

```
GET /my-link/info
Authorization: Bearer tok_7f3a9c2e1d84b650af29e4c73812fd05
```

**Response — 200 OK**

| Field | Type | Description |
|---|---|---|
| `code` | string | Short code. |
| `originalUrl` | string | The original URL. |
| `shortUrl` | string | Fully qualified short URL. |
| `createdAt` | string (ISO 8601) | Creation timestamp. |
| `expiresAt` | string (ISO 8601) or `null` | Expiry timestamp. |
| `totalClicks` | integer | Total click count to date. |

```json
{
  "code": "my-link",
  "originalUrl": "https://www.example.com/very/long/path?query=value&another=param",
  "shortUrl": "http://localhost:3000/my-link",
  "createdAt": "2024-01-15T10:00:00.000Z",
  "expiresAt": "2024-01-16T10:00:00.000Z",
  "totalClicks": 142
}
```

**Response — 401 Unauthorized**

```json
{
  "error": {
    "code": "UNAUTHORIZED",
    "message": "Missing or invalid Authorization header.",
    "correlationId": "req-b1c2d3e4"
  }
}
```

**Response — 403 Forbidden**

```json
{
  "error": {
    "code": "FORBIDDEN",
    "message": "Management token does not match this short URL.",
    "correlationId": "req-f7a8b9c0"
  }
}
```

---

### DELETE /:code

Permanently delete a short URL and all associated click data. This operation is irreversible.

**Request**

```
DELETE /my-link
Authorization: Bearer tok_7f3a9c2e1d84b650af29e4c73812fd05
```

**Response — 204 No Content**

```
HTTP/1.1 204 No Content
```

**Response — 401 Unauthorized**

```json
{
  "error": {
    "code": "UNAUTHORIZED",
    "message": "Missing or invalid Authorization header.",
    "correlationId": "req-a2b3c4d5"
  }
}
```

---

### GET /:code/analytics

Retrieve aggregated analytics for a short URL.

**Request**

```
GET /my-link/analytics
Authorization: Bearer tok_7f3a9c2e1d84b650af29e4c73812fd05
```

| Query param | Type | Description |
|---|---|---|
| `from` | string (ISO 8601 date) | Start of the date range. Defaults to 30 days ago. |
| `to` | string (ISO 8601 date) | End of the date range. Defaults to today. |

**Response — 200 OK**

| Field | Type | Description |
|---|---|---|
| `code` | string | Short code. |
| `totalClicks` | integer | Total clicks within the requested range. |
| `timeSeries` | array | Daily click counts. |
| `timeSeries[].date` | string (YYYY-MM-DD) | The day. |
| `timeSeries[].clicks` | integer | Click count for that day. |
| `topReferrers` | array | Top 10 referrers by click count. |
| `topReferrers[].referrer` | string or `null` | Referrer URL, or `null` for direct traffic. |
| `topReferrers[].clicks` | integer | Click count for this referrer. |

```json
{
  "code": "my-link",
  "totalClicks": 142,
  "timeSeries": [
    { "date": "2024-01-13", "clicks": 18 },
    { "date": "2024-01-14", "clicks": 47 },
    { "date": "2024-01-15", "clicks": 77 }
  ],
  "topReferrers": [
    { "referrer": "https://twitter.com", "clicks": 89 },
    { "referrer": "https://linkedin.com", "clicks": 31 },
    { "referrer": null, "clicks": 22 }
  ]
}
```

---

### GET /health

Liveness probe. Returns `200` if the process is running. Does not check dependencies.

**Request**

```
GET /health
```

**Response — 200 OK**

```json
{
  "status": "ok",
  "timestamp": "2024-01-15T10:00:00.000Z"
}
```

---

### GET /ready

Readiness probe. Verifies SQLite database connectivity and in-memory cache operational status. Use this for load balancer health checks and Kubernetes readiness probes.

**Request**

```
GET /ready
```

**Response — 200 OK**

```json
{
  "status": "ready",
  "checks": {
    "database": "ok",
    "cache": "ok"
  },
  "timestamp": "2024-01-15T10:00:00.000Z"
}
```

**Response — 503 Service Unavailable**

```json
{
  "status": "not_ready",
  "checks": {
    "database": "error: SQLITE_CANTOPEN",
    "cache": "ok"
  },
  "timestamp": "2024-01-15T10:00:00.000Z"
}
```

---

## OpenAPI 3.0 Specification

```yaml
openapi: 3.0.3
info:
  title: URL Shortener API
  version: 1.0.0
  description: >
    Self-hosted URL shortener with analytics, TTL support, and management tokens.
servers:
  - url: http://localhost:3000
    description: Local development

components:
  securitySchemes:
    ManagementToken:
      type: http
      scheme: bearer
      description: >
        Management token returned by POST /shorten.
        Required for info, analytics, and delete operations.

  schemas:
    ShortenRequest:
      type: object
      required:
        - url
      properties:
        url:
          type: string
          format: uri
          example: https://www.example.com/very/long/path?query=value
        alias:
          type: string
          pattern: '^[a-zA-Z0-9-]+$'
          minLength: 1
          maxLength: 32
          example: my-link
        ttl:
          type: integer
          minimum: 0
          description: Time-to-live in seconds. 0 means never expires.
          example: 86400

    ShortenResponse:
      type: object
      properties:
        shortUrl:
          type: string
          format: uri
          example: http://localhost:3000/my-link
        code:
          type: string
          example: my-link
        managementToken:
          type: string
          example: tok_7f3a9c2e1d84b650af29e4c73812fd05
        expiresAt:
          type: string
          format: date-time
          nullable: true
          example: "2024-01-16T10:00:00.000Z"
        createdAt:
          type: string
          format: date-time
          example: "2024-01-15T10:00:00.000Z"

    InfoResponse:
      type: object
      properties:
        code:
          type: string
          example: my-link
        originalUrl:
          type: string
          format: uri
          example: https://www.example.com/very/long/path?query=value
        shortUrl:
          type: string
          format: uri
          example: http://localhost:3000/my-link
        createdAt:
          type: string
          format: date-time
          example: "2024-01-15T10:00:00.000Z"
        expiresAt:
          type: string
          format: date-time
          nullable: true
          example: "2024-01-16T10:00:00.000Z"
        totalClicks:
          type: integer
          example: 142

    AnalyticsResponse:
      type: object
      properties:
        code:
          type: string
          example: my-link
        totalClicks:
          type: integer
          example: 142
        timeSeries:
          type: array
          items:
            type: object
            properties:
              date:
                type: string
                format: date
                example: "2024-01-15"
              clicks:
                type: integer
                example: 77
        topReferrers:
          type: array
          items:
            type: object
            properties:
              referrer:
                type: string
                nullable: true
                example: https://twitter.com
              clicks:
                type: integer
                example: 89

    HealthResponse:
      type: object
      properties:
        status:
          type: string
          enum: [ok]
          example: ok
        timestamp:
          type: string
          format: date-time
          example: "2024-01-15T10:00:00.000Z"

    ReadyResponse:
      type: object
      properties:
        status:
          type: string
          enum: [ready, not_ready]
          example: ready
        checks:
          type: object
          properties:
            database:
              type: string
              example: ok
            cache:
              type: string
              example: ok
        timestamp:
          type: string
          format: date-time
          example: "2024-01-15T10:00:00.000Z"

    ErrorResponse:
      type: object
      properties:
        error:
          type: object
          properties:
            code:
              type: string
              example: NOT_FOUND
            message:
              type: string
              example: Short URL not found or has expired.
            correlationId:
              type: string
              example: req-d3e4f5a6

paths:
  /shorten:
    post:
      summary: Create a shortened URL
      operationId: createShortUrl
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/ShortenRequest'
      responses:
        '201':
          description: Short URL created successfully.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ShortenResponse'
        '409':
          description: Alias already in use.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
        '422':
          description: Validation error.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
        '429':
          description: Rate limit exceeded.
          headers:
            Retry-After:
              schema:
                type: integer
              description: Seconds until the rate limit window resets.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'

  /{code}:
    get:
      summary: Redirect to original URL
      operationId: redirect
      parameters:
        - name: code
          in: path
          required: true
          schema:
            type: string
          example: my-link
        - name: permanent
          in: query
          required: false
          schema:
            type: boolean
          description: If true, respond with 301 instead of 302.
      responses:
        '302':
          description: Redirect to original URL (default).
          headers:
            Location:
              schema:
                type: string
                format: uri
        '301':
          description: Permanent redirect (when permanent=true).
          headers:
            Location:
              schema:
                type: string
                format: uri
        '404':
          description: Short URL not found or expired.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
        '429':
          description: Rate limit exceeded.
          headers:
            Retry-After:
              schema:
                type: integer
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'

    delete:
      summary: Delete a short URL and all analytics data
      operationId: deleteShortUrl
      security:
        - ManagementToken: []
      parameters:
        - name: code
          in: path
          required: true
          schema:
            type: string
          example: my-link
      responses:
        '204':
          description: Deleted successfully. No content returned.
        '401':
          description: Missing or invalid Authorization header.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
        '403':
          description: Token does not match this short URL.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
        '404':
          description: Short URL not found.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'

  /{code}/info:
    get:
      summary: Get metadata for a short URL
      operationId: getShortUrlInfo
      security:
        - ManagementToken: []
      parameters:
        - name: code
          in: path
          required: true
          schema:
            type: string
          example: my-link
      responses:
        '200':
          description: Short URL metadata.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/InfoResponse'
        '401':
          description: Missing or invalid Authorization header.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
        '403':
          description: Token does not match this short URL.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
        '404':
          description: Short URL not found.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'

  /{code}/analytics:
    get:
      summary: Get aggregated analytics for a short URL
      operationId: getAnalytics
      security:
        - ManagementToken: []
      parameters:
        - name: code
          in: path
          required: true
          schema:
            type: string
          example: my-link
        - name: from
          in: query
          required: false
          schema:
            type: string
            format: date
          description: Start date (inclusive). Defaults to 30 days ago.
          example: "2024-01-01"
        - name: to
          in: query
          required: false
          schema:
            type: string
            format: date
          description: End date (inclusive). Defaults to today.
          example: "2024-01-15"
      responses:
        '200':
          description: Aggregated analytics data.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/AnalyticsResponse'
        '401':
          description: Missing or invalid Authorization header.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
        '403':
          description: Token does not match this short URL.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
        '404':
          description: Short URL not found.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'

  /health:
    get:
      summary: Liveness probe
      operationId: healthCheck
      responses:
        '200':
          description: Process is running.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/HealthResponse'

  /ready:
    get:
      summary: Readiness probe
      operationId: readinessCheck
      responses:
        '200':
          description: Service is ready to accept traffic.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ReadyResponse'
        '503':
          description: Service is not ready (dependency failure).
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ReadyResponse'
```

---

## Operational Notes

### Database

The SQLite file operates in WAL (Write-Ahead Logging) mode for improved read concurrency. The `DatabaseMigrations` component runs idempotent `CREATE TABLE IF NOT EXISTS` statements on every startup — no separate migration command is needed.

Tables created on startup:

- `urls` — stores code, original URL, management token hash, TTL metadata.
- `clicks` — stores individual click events (code, timestamp, referrer, user-agent).
- Indexes on `urls.code` and `clicks.code` + `clicks.timestamp` for analytics query performance.

Back up the SQLite file by copying it while the service is running — WAL mode is safe for filesystem-level hot copies.

### Logging

All logs are structured JSON emitted to stdout. Each log line includes a `correlationId` that matches the `correlationId` in API error responses, allowing request tracing across log lines.

Set `LOG_PRETTY=true` in development for human-readable output. **Do not use** `LOG_PRETTY=true` in production — it disables structured parsing.

### Rate Limiting

Rate limits are tracked in-memory per IP address using a sliding window. Limits reset when the process restarts. If you run multiple instances behind a load balancer, each instance maintains independent counters — consider a shared Redis-backed rate limiter for multi-instance deployments.

| Endpoint | Limit |
|---|---|
| `POST /shorten` | 20 requests/minute/IP |
| `GET /:code` | 200 requests/minute/IP |

Clients that exceed limits receive `429 Too Many Requests` with a `Retry-After` header specifying seconds until the window resets.

### Cache

The in-memory LRU cache stores `code → originalUrl` mappings with per-entry TTL enforcement. It is bounded to `CACHE_MAX_ENTRIES` (default 10,000) entries. When a short URL is deleted via `DELETE /:code`, its entry is synchronously evicted from the cache before the response is returned.

Cache state is lost on process restart — the application falls back to SQLite reads transparently and rebuilds the cache on demand.

### Deployment behind a reverse proxy

Set `X-Forwarded-For` trust on your proxy so that rate limiting operates on real client IPs rather than the proxy address. If using nginx, add to your Express configuration:

```javascript
app.set('trust proxy', 1);
```

Set `BASE_URL` to your public domain so that `shortUrl` values in responses contain the correct external address:

```dotenv
BASE_URL=https://short.yourdomain.com
```