# Architecture Overview

## System Summary

This project implements an **Agentic SDLC Orchestration System** that automates the full software development lifecycle for a URL shortener service. The system is the primary deliverable — the URL shortener is the artifact it produces.

## Two-System Architecture

```
┌─────────────────────────────────────────────────────────────┐
│              AGENTIC SDLC ORCHESTRATOR                       │
│                                                              │
│  DAG Engine ──→ Stage Executor ──→ LLM Agents               │
│      ↕               ↕                  ↕                   │
│  Context Store   Approval Gates    Anthropic API / Bedrock   │
│      ↕               ↕                  ↕                   │
│  Audit Logger    Policy Check      Code Generation           │
│      ↕               ↕                  ↕                   │
│  Metrics         Retry/Rollback    File Writer               │
│      ↕               ↕                                       │
│  EventBus ───→ DashboardServer (SSE) ──→ Browser UI          │
│                                                              │
│  Produces ──────────────────────────────────────────────────►│
│                                                              │
│              URL SHORTENER SERVICE                           │
│                                                              │
│  POST /api/urls ──→ UrlService ──→ SqliteAdapter             │
│  GET /:code ──────→ UrlService ──→ AnalyticsService          │
│  GET /api/urls/:code/analytics ──→ AnalyticsService          │
└─────────────────────────────────────────────────────────────┘
```

---

## Orchestrator Components

### DAG Engine (`src/orchestrator/dag/`)

| Component | Responsibility |
|---|---|
| `DependencyGraph` | Registers nodes and edges. Validates for cycles. Computes execution levels via Kahn's algorithm |
| `DagExecutor` | Traverses levels. Runs nodes at the same level in parallel (Promise.all). Enforces entry/exit gates |

**Non-linear execution**: Architecture and Risk Assessment run in parallel at Level 1. Implementation cannot start until both complete (Level 2). This is not a linear pipeline.

### Context Layer (`src/orchestrator/context/`)

| Component | Responsibility |
|---|---|
| `WorkflowContext` | Shared state bus. Every stage reads prior outputs here; writes its own output here |
| `DecisionLineage` | Append-only log of every agent decision with rationale, alternatives, and trade-offs |
| `ContextSerializer` | Persists context to disk for resumability after safe-stop |

### Governance Layer (`src/orchestrator/governance/`)

| Component | Responsibility |
|---|---|
| `IApprovalGate` | Interface for human approval — production uses CLI, tests use mock |
| `CliApprovalGate` | Terminal-based interactive approval gate |
| `PolicyGuardrails` | Rule-based validator for generated code: no secrets, no SQL injection, no eval() |
| `SafeStop` | Handles SIGINT/SIGTERM — finishes current stage, persists context, halts |

### Resilience Layer (`src/orchestrator/resilience/`)

| Component | Responsibility |
|---|---|
| `RetryPolicy` | Bounded exponential backoff: max 3 retries, 2x multiplier, 30s ceiling |
| `FallbackHandler` | Per-stage fallback registration and execution when retries are exhausted |
| `RollbackController` | File system rollback: deletes files written by a stage on failure |
| `ResilienceCoordinator` | Composes all three — single entry point for DagExecutor |

### Observability Layer (`src/orchestrator/observability/`)

| Component | Responsibility |
|---|---|
| `AuditLogger` | Append-only JSONL audit trail — one entry per event, with workflow/trace correlation IDs |
| `MetricsCollector` | Tracks success rate, retry count, MTTR, and end-to-end latency |
| `TraceContext` | Generates workflow and trace IDs — propagated to all components |

### Agents (`src/orchestrator/agents/`)

Each agent extends `BaseAgent` which handles LLM invocation, JSON parsing, and token tracking.

**LLM Provider Toggle** — configured via `LLM_PROVIDER` in `.env`:

| `LLM_PROVIDER` | Client used | Auth required |
|---|---|---|
| `anthropic` | `@anthropic-ai/sdk` direct | `ANTHROPIC_API_KEY` |
| `bedrock` | `@anthropic-ai/bedrock-sdk` | AWS credentials (env vars / `~/.aws/credentials` / instance role) |
| *(unset)* | Auto-detect: Anthropic if `ANTHROPIC_API_KEY` is present, otherwise Bedrock | — |

Bedrock model IDs are automatically prefixed with the CRIS cross-region inference format: `us.anthropic.claude-sonnet-4-6` (or `eu.` for EU regions). No other code changes are needed to switch providers.

```bash
# Use direct Anthropic API
LLM_PROVIDER=anthropic
ANTHROPIC_API_KEY=sk-ant-...

# Use Amazon Bedrock (existing AWS credentials)
LLM_PROVIDER=bedrock
AWS_REGION=us-west-2
```

| Agent | SDLC Role |
|---|---|
| `RequirementsAgent` | Normalizes requirement, flags ambiguities, decomposes tasks |
| `ArchitectureAgent` | Designs components, API contracts, DB schema, records key decisions |
| `ImplementationAgent` | Generates TypeScript files **one at a time** — each in its own LLM call. File list comes from `ArchitectureDesign.suggestedFiles` (architecture agent decides what to build for any requirement). If `suggestedFiles` is absent, falls back to `deriveFileSpecsFromComponents()` which maps component responsibilities to file paths generically (works for any project). Each file path is sanitised via `sanitizeFilePath()`: strips path traversal (`../`), removes spaces and illegal characters from filename segments, ensures `.ts` extension, and if the path doesn't start with `src/` or `tests/` it is prefixed with `src/url-shortener/services/` as a safe fallback. Per-file `PolicyGuardrails` validation runs before writing to disk with up to 3 self-correction attempts. |
| `TestingAgent` | Generates unit + integration tests, analyzes failures for re-planning |
| `DocumentationAgent` | Generates API spec (OpenAPI YAML), README, setup instructions |
| `RiskAssessmentAgent` | Identifies risks by category, proposes mitigations |
| `ClarificationAgent` | Surfaces interpretations for ambiguous requirements |
| `CodebaseScanAgent` | Brownfield impact analysis — identifies impacted files and breaking changes |
| `ReleaseReadinessAgent` | Generates release checklist, determines go/no-go |

### Replanning Layer (`src/orchestrator/replanning/`)

| Component | Responsibility |
|---|---|
| `ChangeDetector` | SHA-256 content hashing to detect when upstream output changed from prior run |
| `ImpactAnalyzer` | BFS transitive closure to find all downstream nodes affected by a change |
| `Replanner` | Resets affected nodes to PENDING and logs the re-planning decision |

---

## DAG Execution Model

### Greenfield DAG

```
Level 0:  [REQUIREMENTS]
               ↓ ↘
Level 1:  [RISK_ASSESSMENT]  [ARCHITECTURE]  ← parallel, both gate on requirements
               ↓ ↙
Level 2:  [IMPLEMENTATION]  ← entry gate: both prior stages must complete
               ↓
Level 3:  [TESTING]
               ↓
Level 4:  [DOCUMENTATION]
               ↓
Level 5:  [RELEASE_GATE]  ← human approval (CRITICAL)
```

### Brownfield DAG (linear — impact-analysis-gated)

```
[REQUIREMENTS] → [CODEBASE_SCAN] → [ARCHITECTURE] → [IMPLEMENTATION]
→ [TESTING] → [DOCUMENTATION] → [RELEASE_GATE]
```

### Ambiguous DAG (human interpretation selection at start)

```
[REQUIREMENTS] ← human picks interpretation here
    ↓ ↘
[RISK] [ARCHITECTURE] → [IMPLEMENTATION] → [TESTING] → [DOCS] → [RELEASE_GATE]
```

---

## Node State Machine

```
PENDING ──────────────────────────────────────────────────────┐
  │                                                           │
  ▼                                                           │
WAITING_ENTRY_GATE                                            │
  │ gate passes                                               │
  ▼                                                           │
WAITING_APPROVAL (if requiresApproval: true)                  │
  │ approved              rejected                            │
  ▼                         ▼                                 │
RUNNING           APPROVAL_DENIED → SAFE_STOPPED              │
  │ success        │ failure                                  │
  ▼                ▼                                          │
COMPLETED       RETRYING (×maxRetries)                        │
                    │ exhausted                               │
                    ▼                                         │
                 FALLBACK (if registered)                     │
                    │ no fallback                             │
                    ▼                                         │
                 FAILED → ROLLED_BACK ───────────────────────►┘
```

---

## Generated Output Isolation

All agent-generated files are written to a **run-specific directory**, never mixed with the orchestrator's own source code:

```
url-shortener-agent/
├── src/orchestrator/          ← orchestrator code (committed to git)
├── src/dashboard/             ← dashboard code (committed to git)
├── docs/                      ← orchestrator docs (committed to git)
│
└── generated/                 ← gitignored — all agent output
    ├── latest.json            ← pointer to most recent run
    └── wf-<workflowId>/       ← isolated per run
        ├── src/               ← generated source code
        ├── tests/             ← generated tests
        └── docs/              ← generated docs (release-readiness, api-spec, setup)
```

**Why per-run isolation matters:**
- Multiple Greenfield runs don't overwrite each other
- Brownfield finds the previous run via `generated/latest.json` without needing a workflowId
- The engineer can open `generated/<workflowId>/` as a standalone project and run it independently
- Rollback deletes files only from the run's own directory

**`StageInput.outputDir`** is set by `OrchestratorEngine` to `generated/<workflowId>` and passed to every stage. Documentation, testing, and implementation stages all write to `input.outputDir`. If absent, stages default to `generated/default`.

**Brownfield output directory:** `ImplementationStage` reads `generated/latest.json` and writes changes into the previous Greenfield run's folder — so Brownfield enhancements are applied to the existing generated project in place.

---

## URL Shortener Service

### API Endpoints

| Method | Path | Description |
|---|---|---|
| POST | /api/urls | Create a short URL (optional custom alias, expiry) |
| GET | /:code | Redirect to original URL (301), records analytics |
| GET | /api/urls/:code/analytics | Click count, daily breakdown, top referrers |
| DELETE | /api/urls/:code | Deactivate a short URL |

### Key Design Decisions

**SQLite over PostgreSQL**: zero-dependency local setup, synchronous API safe for single-process prototype. Trade-off: does not scale horizontally.

**Base62 short codes**: `crypto.randomBytes` for unpredictability. 7 chars = 3.5 trillion codes before collision becomes likely.

**IP hashing**: stores `SHA-256(ip)[0:16]` not the raw IP. Enables unique visitor estimation without PII storage.

**301 vs 302**: 301 (permanent) — browsers cache it, reducing load on the service. Trade-off: harder to change destination after first visit.

**Analytics via setImmediate**: redirect completes instantly, click recording happens in the next event loop tick. No latency impact on user redirect.

---

## Dashboard System (`src/dashboard/`)

The orchestrator ships with a real-time web dashboard that replaces terminal approval prompts with interactive browser UI.

| Component | Responsibility |
|---|---|
| `OrchestratorEventBus` | Typed `EventEmitter` — DAG executor, audit logger, and engine publish events here |
| `DashboardServer` | Express + SSE server. Serves the UI, streams events to browser, handles approval HTTP POST |
| `WebApprovalGate` | Implements `IApprovalGate` — suspends execution and waits for browser button click |
| `public/index.html` | Vanilla JS single-page app — live DAG, metrics panel, approval modal, audit log stream |

**How it works:**
1. `npm run scenario:dashboard` starts the server on `http://localhost:4000`
2. Engineer selects a scenario and clicks **Run** — this calls `POST /api/run`
3. `DashboardServer` starts the orchestrator with `WebApprovalGate` and the `OrchestratorEventBus`
4. Every node state change, audit entry, and metrics update is published to `OrchestratorEventBus`
5. `DashboardServer` subscribes and forwards all events to all connected browser tabs via SSE (`GET /events`)
6. When an approval checkpoint fires, the browser shows a modal — engineer clicks Approve/Reject/Defer
7. Browser posts `POST /api/approve/:id` → `WebApprovalGate.resolveApproval()` → orchestrator resumes

**DIP in action:** `DagExecutor` and `OrchestratorEngine` depend on `IApprovalGate` — swapping `CliApprovalGate` for `WebApprovalGate` requires zero changes to orchestrator code.

---

## SOLID Principles Applied

| Principle | Example |
|---|---|
| **S** | `DagExecutor` executes; `DependencyGraph` models. `AuditLogger` logs; `MetricsCollector` measures |
| **O** | New stages extend `BaseStage` — never modify it |
| **L** | `SqliteAdapter` and any future `PostgresAdapter` are interchangeable through `IDatabaseAdapter` |
| **I** | `IApprovalGate`, `IAuditLogger`, `IDatabaseAdapter` — focused single-method interfaces |
| **D** | `DagExecutor` depends on `IApprovalGate`, not `CliApprovalGate` — tests use `MockApprovalGate` |
