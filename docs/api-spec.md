# URL Shortener API Reference

**Version:** 1.0  
**Base URL:** `https://api.short.example.com`

---

## Table of Contents

1. [Overview](#overview)
2. [Authentication](#authentication)
3. [Rate Limiting](#rate-limiting)
4. [Error Handling](#error-handling)
5. [Endpoints](#endpoints)
   - [POST /shorten](#post-shorten)
   - [GET /:code](#get-code)
   - [GET /:code/info](#get-codeinfo)
   - [DELETE /:code](#delete-code)
   - [GET /:code/analytics](#get-codeanalytics)
   - [GET /health](#get-health)
   - [GET /ready](#get-ready)
6. [Data Models](#data-models)
7. [Correlation IDs](#correlation-ids)

---

## Overview

The URL Shortener API converts long URLs into short, shareable links with optional custom aliases and automatic expiry. Each shortened URL is issued a **management token** at creation time. This token is required to read metadata, view analytics, or delete the link. There is no user account system — the token is the sole credential for a given short URL.

Redirects are recorded asynchronously (click events do not block the redirect response). Analytics data may lag the actual redirect by a few seconds.

---

## Authentication

All protected endpoints require the management token returned by `POST /shorten`. Pass it as a Bearer token in the `Authorization` header.

Authorization: Bearer <management_token>
Tokens are bound to a single short code. A token for `abc1234` cannot be used to manage `xyz5678`.

There is no token refresh mechanism. Store the token securely at creation time — it cannot be retrieved later.

---

## Rate Limiting

Rate limiting is applied per originating IP address using a sliding-window algorithm.

| Endpoint | Limit | Window |
|---|---|---|
| `POST /shorten` | 20 requests | 1 minute |
| `GET /:code` (redirect) | 200 requests | 1 minute |
| All other endpoints | No limit | — |

When a limit is exceeded, the API responds with `429 Too Many Requests` and includes a `Retry-After` header indicating the number of seconds until the window resets.

**Example 429 response:**

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 47
Content-Type: application/json

{
  "error": {
    "code": "RATE_LIMIT_EXCEEDED",
    "message": "Too many requests. Please retry after 47 seconds.",
    "correlationId": "req_01HXYZ9K3P2WQMBVDT4N7CFGRE"
  }
}
```

---

## Error Handling

All error responses use a consistent JSON envelope regardless of the HTTP status code.

**Error envelope schema:**

| Field | Type | Description |
|---|---|---|
| `error.code` | string | Machine-readable error identifier |
| `error.message` | string | Human-readable description |
| `error.correlationId` | string | Request correlation ID for tracing |
| `error.details` | array \| undefined | Validation errors, present on 422 responses only |

**HTTP status codes used:**

| Status | Meaning |
|---|---|
| `400` | Malformed request body or invalid parameters |
| `401` | Missing or invalid management token |
| `404` | Short code not found or has expired |
| `409` | Custom alias already in use |
| `422` | Request body failed schema validation |
| `429` | Rate limit exceeded |
| `500` | Internal server error |

**Example 422 validation error:**

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request body validation failed.",
    "correlationId": "req_01HXYZ9K3P2WQMBVDT4N7CFGRE",
    "details": [
      {
        "field": "url",
        "message": "Invalid URL format. Must include scheme (http or https)."
      },
      {
        "field": "ttlSeconds",
        "message": "Must be a positive integer."
      }
    ]
  }
}
```

---

## Endpoints

---

### POST /shorten

Create a shortened URL. Optionally provide a custom alias and a time-to-live (TTL). Returns the short URL and a management token required for all subsequent operations on this link.

**Rate limit:** 20 requests/minute per IP.

#### Request

```
POST /shorten
Content-Type: application/json
```

**Request body:**

| Field | Type | Required | Constraints | Description |
|---|---|---|---|---|
| `url` | string | Yes | Valid http/https URL, max 2048 chars | The original destination URL |
| `alias` | string | No | 3–32 chars, `[a-zA-Z0-9_-]` only | Custom short code. Auto-generated (7 chars, base62) if omitted |
| `ttlSeconds` | integer | No | Min: 60, Max: 31536000 (365 days) | Seconds until the link expires. No expiry if omitted |

**Example — minimal request:**

```http
POST /shorten HTTP/1.1
Host: api.short.example.com
Content-Type: application/json

{
  "url": "https://www.example.com/blog/2024/how-to-build-a-url-shortener-with-nodejs"
}
```

**Example — with custom alias and TTL:**

```http
POST /shorten HTTP/1.1
Host: api.short.example.com
Content-Type: application/json

{
  "url": "https://www.example.com/blog/2024/how-to-build-a-url-shortener-with-nodejs",
  "alias": "node-blog",
  "ttlSeconds": 604800
}
```

#### Response

**`201 Created`**

| Field | Type | Description |
|---|---|---|
| `shortUrl` | string | The full shortened URL ready to share |
| `code` | string | The short code component only |
| `originalUrl` | string | The destination URL as stored |
| `managementToken` | string | Opaque token required for info, analytics, and delete operations |
| `expiresAt` | string \| null | ISO 8601 timestamp of expiry, or `null` if permanent |
| `createdAt` | string | ISO 8601 timestamp of creation |

**Example response — auto-generated code:**

```http
HTTP/1.1 201 Created
Content-Type: application/json

{
  "shortUrl": "https://api.short.example.com/mT7kXpQ",
  "code": "mT7kXpQ",
  "originalUrl": "https://www.example.com/blog/2024/how-to-build-a-url-shortener-with-nodejs",
  "managementToken": "tok_v1_4f8b2c1d9e3a7f0c5b6d2e8a1f4c9b7e3d5a2f0b8e1c4d7a9f2b5e8c3d6a0f",
  "expiresAt": null,
  "createdAt": "2024-07-15T10:23:45.000Z"
}
```

**Example response — custom alias with TTL:**

```http
HTTP/1.1 201 Created
Content-Type: application/json

{
  "shortUrl": "https://api.short.example.com/node-blog",
  "code": "node-blog",
  "originalUrl": "https://www.example.com/blog/2024/how-to-build-a-url-shortener-with-nodejs",
  "managementToken": "tok_v1_9c2e5a8b1f4d7e0c3a6f9b2e5d8c1a4f7b0e3c6d9a2f5b8e1c4d7a0f3b6e9c",
  "expiresAt": "2024-07-22T10:23:45.000Z",
  "createdAt": "2024-07-15T10:23:45.000Z"
}
```

**Error responses:**

| Status | Error Code | Trigger |
|---|---|---|
| `409 Conflict` | `ALIAS_CONFLICT` | The requested custom alias is already in use |
| `422 Unprocessable Entity` | `VALIDATION_ERROR` | Request body failed schema validation |

**Example `409` response:**

```http
HTTP/1.1 409 Conflict
Content-Type: application/json

{
  "error": {
    "code": "ALIAS_CONFLICT",
    "message": "The alias 'node-blog' is already in use. Choose a different alias or omit it to auto-generate one.",
    "correlationId": "req_01HY2A5N8Q3VRKCXEP7M4BDJFT"
  }
}
```

---

### GET /:code

Redirect to the original URL associated with the short code. Click events (timestamp, referrer, user-agent) are recorded asynchronously and do not add latency to the redirect.

By default, the response is `302 Found` (not cached by browsers). Append `?permanent=true` to opt into a `301 Moved Permanently` response, which browsers and CDNs will cache — use this only for links that will never change destination.

**Rate limit:** 200 requests/minute per IP.

#### Request

```
GET /:code
```

| Parameter | Location | Type | Description |
|---|---|---|---|
| `code` | path | string | The short code |
| `permanent` | query | boolean | If `true`, returns 301 instead of 302 |

**Example — standard redirect:**

```http
GET /mT7kXpQ HTTP/1.1
Host: api.short.example.com
```

**Example — permanent redirect opt-in:**

```http
GET /mT7kXpQ?permanent=true HTTP/1.1
Host: api.short.example.com
```

#### Response

**`302 Found` (default):**

```http
HTTP/1.1 302 Found
Location: https://www.example.com/blog/2024/how-to-build-a-url-shortener-with-nodejs
```

**`301 Moved Permanently` (opt-in):**

```http
HTTP/1.1 301 Moved Permanently
Location: https://www.example.com/blog/2024/how-to-build-a-url-shortener-with-nodejs
```

**Error responses:**

| Status | Error Code | Trigger |
|---|---|---|
| `404 Not Found` | `CODE_NOT_FOUND` | Short code does not exist |
| `404 Not Found` | `LINK_EXPIRED` | Short code existed but the TTL has elapsed |

**Example `404` — expired link:**

```http
HTTP/1.1 404 Not Found
Content-Type: application/json

{
  "error": {
    "code": "LINK_EXPIRED",
    "message": "This link expired on 2024-07-22T10:23:45.000Z and is no longer available.",
    "correlationId": "req_01HY3C7P9R4WSKDYFQ8N5CEJGU"
  }
}
```

---

### GET /:code/info

Retrieve stored metadata for a short URL. Requires the management token issued at creation.

#### Request

```
GET /:code/info
Authorization: Bearer <management_token>
```

| Parameter | Location | Type | Description |
|---|---|---|---|
| `code` | path | string | The short code |
| `Authorization` | header | string | `Bearer <management_token>` |

**Example:**

```http
GET /mT7kXpQ/info HTTP/1.1
Host: api.short.example.com
Authorization: Bearer tok_v1_4f8b2c1d9e3a7f0c5b6d2e8a1f4c9b7e3d5a2f0b8e1c4d7a9f2b5e8c3d6a0f
```

#### Response

**`200 OK`**

| Field | Type | Description |
|---|---|---|
| `code` | string | The short code |
| `shortUrl` | string | Full shortened URL |
| `originalUrl` | string | Destination URL |
| `createdAt` | string | ISO 8601 creation timestamp |
| `expiresAt` | string \| null | ISO 8601 expiry timestamp, or `null` |
| `totalClicks` | integer | Total redirect events recorded to date |

**Example response:**

```http
HTTP/1.1 200 OK
Content-Type: application/json

{
  "code": "mT7kXpQ",
  "shortUrl": "https://api.short.example.com/mT7kXpQ",
  "originalUrl": "https://www.example.com/blog/2024/how-to-build-a-url-shortener-with-nodejs",
  "createdAt": "2024-07-15T10:23:45.000Z",
  "expiresAt": null,
  "totalClicks": 142
}
```

**Error responses:**

| Status | Error Code | Trigger |
|---|---|---|
| `401 Unauthorized` | `UNAUTHORIZED` | Missing, malformed, or invalid management token |
| `404 Not Found` | `CODE_NOT_FOUND` | Short code does not exist |

**Example `401` response:**

```http
HTTP/1.1 401 Unauthorized
Content-Type: application/json

{
  "error": {
    "code": "UNAUTHORIZED",
    "message": "A valid management token is required. Provide it as 'Authorization: Bearer <token>'.",
    "correlationId": "req_01HY4D8Q0S5XTLEYGROA6DFKHV"
  }
}
```

---

### DELETE /:code

Permanently delete a short URL and all associated click analytics data. This action is irreversible. The short code becomes available for reuse after deletion.

#### Request

```
DELETE /:code
Authorization: Bearer <management_token>
```

| Parameter | Location | Type | Description |
|---|---|---|---|
| `code` | path | string | The short code |
| `Authorization` | header | string | `Bearer <management_token>` |

**Example:**

```http
DELETE /mT7kXpQ HTTP/1.1
Host: api.short.example.com
Authorization: Bearer tok_v1_4f8b2c1d9e3a7f0c5b6d2e8a1f4c9b7e3d5a2f0b8e1c4d7a9f2b5e8c3d6a0f
```

#### Response

**`200 OK`**

| Field | Type | Description |
|---|---|---|
| `message` | string | Confirmation message |
| `code` | string | The deleted short code |
| `clicksDeleted` | integer | Number of click records permanently removed |

**Example response:**

```http
HTTP/1.1 200 OK
Content-Type: application/json

{
  "message": "Short URL and all associated data have been permanently deleted.",
  "code": "mT7kXpQ",
  "clicksDeleted": 142
}
```

**Error responses:**

| Status | Error Code | Trigger |
|---|---|---|
| `401 Unauthorized` | `UNAUTHORIZED` | Missing, malformed, or invalid management token |
| `404 Not Found` | `CODE_NOT_FOUND` | Short code does not exist |

---

### GET /:code/analytics

Retrieve aggregated analytics for a short URL. Returns a daily click time-series, the top 10 referrers, and total click count. Requires the management token.

#### Request

```
GET /:code/analytics
Authorization: Bearer <management_token>
```

| Parameter | Location | Type | Description |
|---|---|---|---|
| `code` | path | string | The short code |
| `Authorization` | header | string | `Bearer <management_token>` |

**Example:**

```http
GET /mT7kXpQ/analytics HTTP/1.1
Host: api.short.example.com
Authorization: Bearer tok_v1_4f8b2c1d9e3a7f0c5b6d2e8a1f4c9b7e3d5a2f0b8e1c4d7a9f2b5e8c3d6a0f
```

#### Response

**`200 OK`**

| Field | Type | Description |
|---|---|---|
| `code` | string | The short code |
| `totalClicks` | integer | All-time click count |
| `timeSeries` | array | Daily click counts, ordered ascending by date |
| `timeSeries[].date` | string | ISO 8601 date (`YYYY-MM-DD`) |
| `timeSeries[].clicks` | integer | Click count for that calendar day (UTC) |
| `topReferrers` | array | Up to 10 referrer origins, ordered by click count descending |
| `topReferrers[].referrer` | string | Referrer origin URL, or `"(direct)"` if no Referer header was present |
| `topReferrers[].clicks` | integer | Click count from this referrer |

**Example response:**

```http
HTTP/1.1 200 OK
Content-Type: application/json

{
  "code": "mT7kXpQ",
  "totalClicks": 142,
  "timeSeries": [
    { "date": "2024-07-15", "clicks": 38 },
    { "date": "2024-07-16", "clicks": 25 },
    { "date": "2024-07-17", "clicks": 19 },
    { "date": "2024-07-18", "clicks": 14 },
    { "date": "2024-07-19", "clicks": 21 },
    { "date": "2024-07-20", "clicks": 17 },
    { "date": "2024-07-21", "clicks": 8 }
  ],
  "topReferrers": [
    { "referrer": "https://news.ycombinator.com", "clicks": 61 },
    { "referrer": "https://twitter.com", "clicks": 34 },
    { "referrer": "(direct)", "clicks": 28 },
    { "referrer": "https://www.reddit.com", "clicks": 11 },
    { "referrer": "https://www.linkedin.com", "clicks": 8 }
  ]
}
```

**Error responses:**

| Status | Error Code | Trigger |
|---|---|---|
| `401 Unauthorized` | `UNAUTHORIZED` | Missing, malformed, or invalid management token |
| `404 Not Found` | `CODE_NOT_FOUND` | Short code does not exist |

---

### GET /health

Liveness probe. Returns `200` if the process is running. Does not check database or cache connectivity. Suitable for use with container restart policies (e.g., Kubernetes `livenessProbe`).

#### Request

```
GET /health
```

**Example:**

```http
GET /health HTTP/1.1
Host: api.short.example.com
```

#### Response

**`200 OK`**

```http
HTTP/1.1 200 OK
Content-Type: application/json

{
  "status": "ok"
}
```

This endpoint never returns a non-2xx status from application logic. A non-200 response indicates a process-level failure (e.g., the process is not running or the port is not bound).

---

### GET /ready

Readiness probe. Verifies that the SQLite database is reachable and the in-memory LRU cache is operational. Returns `200` only when all dependencies are healthy. Suitable for Kubernetes `readinessProbe` or load balancer health checks — traffic should only be routed to instances returning `200` from this endpoint.

#### Request

```
GET /ready
```

**Example:**

```http
GET /ready HTTP/1.1
Host: api.short.example.com
```

#### Response

**`200 OK` — all dependencies healthy:**

```http
HTTP/1.1 200 OK
Content-Type: application/json

{
  "status": "ready",
  "checks": {
    "database": "ok",
    "cache": "ok"
  }
}
```

**`503 Service Unavailable` — dependency failure:**

```http
HTTP/1.1 503 Service Unavailable
Content-Type: application/json

{
  "status": "not_ready",
  "checks": {
    "database": "error: SQLITE_CANTOPEN: unable to open database file",
    "cache": "ok"
  }
}
```

---

## Data Models

### ShortenRequest

```json
{
  "url": "https://www.example.com/very/long/path",
  "alias": "my-link",
  "ttlSeconds": 86400
}
```

| Field | Type | Required | Validation |
|---|---|---|---|
| `url` | string | Yes | Valid URL, `http` or `https` scheme, max 2048 characters |
| `alias` | string | No | 3–32 characters, pattern `^[a-zA-Z0-9_-]+$` |
| `ttlSeconds` | integer | No | Min 60, Max 31536000 |

### ShortUrl (stored record)

| Field | Type | Nullable | Description |
|---|---|---|---|
| `code` | string | No | Short code, primary key |
| `originalUrl` | string | No | Destination URL |
| `createdAt` | string (ISO 8601) | No | Creation timestamp |
| `expiresAt` | string (ISO 8601) | Yes | Expiry timestamp; null means no expiry |
| `totalClicks` | integer | No | Denormalized click count |

### ClickEvent (internal)

| Field | Type | Description |
|---|---|---|
| `code` | string | Foreign key to the short URL |
| `timestamp` | string (ISO 8601) | UTC timestamp of the redirect |
| `referrer` | string \| null | Value of the `Referer` header, if present |
| `userAgent` | string \| null | Value of the `User-Agent` header, if present |

---

## Correlation IDs

Every request — successful or failed — is assigned a unique correlation ID. This ID is:

- Included in all JSON error envelopes as `error.correlationId`
- Written to structured server logs alongside the request method, path, status code, and duration
- Returned in the `X-Correlation-Id` response header on every response

**Example header:**

```
X-Correlation-Id: req_01HXYZ9K3P2WQMBVDT4N7CFGRE
```

When reporting an issue, include this ID to allow the request to be located in server logs.