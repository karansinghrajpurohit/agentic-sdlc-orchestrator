# Three Scenarios: Decomposition, Orchestration, Validation

The orchestrator demonstrates three distinct scenario types required by the assessment. Each is a runnable end-to-end workflow that shows requirement understanding, task decomposition, agentic orchestration, and validation.

---

## How to Run

```bash
# With the dashboard (recommended — visual DAG execution)
npm run scenario:dashboard
# Then open http://localhost:4000, select a scenario, click Run

# Or via CLI
npm run scenario:greenfield
npm run scenario:brownfield
npm run scenario:ambiguous

# Non-interactive (skip approval prompts)
AUTO_APPROVE=true npm run scenario:greenfield
```

---

## Scenario 1: Greenfield — Build from Scratch

**Requirement:**
> Build a URL shortener REST API service using TypeScript, Express.js, and SQLite.

**Technology constraints in the requirement** (explicitly stated to prevent over-engineering):
- Stack: Node.js 20, TypeScript strict mode, Express.js, SQLite (better-sqlite3), Zod, Jest
- Prohibited: Redis, Pino, Prometheus, GeoIP, OpenTelemetry, or any external service dependency
- Rationale: the document requires "minimal setup, no external service dependencies" — making constraints explicit ensures the agent builds a runnable prototype, not an enterprise stack that can't be installed in a reviewer's environment

**What this demonstrates:**
- CR#1 Requirement Understanding — `RequirementsAgent` normalizes the requirement, flags ambiguities, decomposes into 8 tasks with explicit dependencies
- CR#2 Task Decomposition — tasks are sequenced with dependency graph: database schema before services, services before routes, routes before tests
- CR#4 Parallel execution — Risk Assessment and Architecture run simultaneously at Level 1 of the DAG
- CR#4 Human approval checkpoint — orchestrator pauses at Architecture stage for engineer sign-off before writing any code
- CR#5 Engineering output — `ImplementationAgent` generates TypeScript files, writes them to disk, `PolicyGuardrails` validates before writing
- CR#6 Validation — `TestingStage` executes Jest, results gate the Documentation stage (exit gate)
- CR#4 Final release gate — human CRITICAL approval required before workflow completes

**DAG execution order:**
```
Level 0:  REQUIREMENTS
Level 1:  RISK_ASSESSMENT ──┐
          ARCHITECTURE   ──┘ (parallel — both run, no approval needed here)
Level 2:  IMPLEMENTATION    ← human approval (HIGH)
          Engineer sees completed architecture design before approving code generation.
          This is the correct gate: the high-impact irreversible action is writing code.
Level 3:  TESTING
Level 4:  DOCUMENTATION
Level 5:  RELEASE_GATE      ← stage RUNS first (generates checklist), THEN approval (CRITICAL)
          The stage itself always returns success:true — it produced the report.
          The human approval is the actual release decision.
```

**Artifacts produced:**
| Artifact | Location |
|---|---|
| Requirements analysis (tasks, ambiguities, assumptions) | `WorkflowContext` / audit log |
| Risk assessment report | `WorkflowContext` / audit log |
| Architecture design (components, API contracts, DB schema) | `WorkflowContext` |
| Generated TypeScript source files | Written to `src/url-shortener/` |
| Jest test results | Printed to console |
| OpenAPI 3.0 spec | `docs/api-spec.yaml` |
| Release readiness checklist | `docs/release-readiness.md` |
| Decision lineage | `audit-logs/context/<workflowId>.json` |
| Audit trail (JSONL) | `audit-logs/workflow-audit-<workflowId>.jsonl` |

**Validation gates:**
- Entry gate on IMPLEMENTATION: both REQUIREMENTS and ARCHITECTURE must be in `COMPLETED` state
- Exit gate on TESTING: `success: true` required before DOCUMENTATION starts
- PolicyGuardrails per-file scan: no hardcoded secrets, no SQL injection, no bare eval() — violations trigger a self-correction loop (up to 3 attempts) before the stage fails
- Release gate: human engineer reviews checklist before marking complete

---

## Scenario 2: Brownfield — Enhance Existing Service

**Requirement:**
> Add custom alias support to the existing URL shortener service. Users should be able to specify a custom alias (e.g. /my-brand) instead of a generated short code. Must be additive — existing short codes must continue working.

**What this demonstrates:**
- CR#3 Codebase Reasoning — `CodebaseScanStage` reads all existing `.ts` files in `src/url-shortener/`
- CR#3 Impact Analysis — `CodebaseScanAgent` identifies impacted files: `UrlService.ts`, `urlRoutes.ts`, `SqliteAdapter.ts`, `Url.ts`
- CR#3 Breaking change detection — agent flags whether the change breaks existing API contracts (in this case it does not — purely additive)
- CR#4 Human approval before modifying existing code — engineer reviews impact analysis before implementation starts
- CR#5 Incremental code generation — `ImplementationAgent` generates delta files only, not full regeneration
- CR#6 Regression testing — `TestingStage` runs existing tests alongside new feature tests

**DAG execution order:**
```
REQUIREMENTS → CODEBASE_SCAN → ARCHITECTURE ← human approval
→ IMPLEMENTATION → TESTING → DOCUMENTATION → RELEASE_GATE
```
*(linear — each stage fully depends on the prior, no parallelism needed for impact-gated changes)*

**How Brownfield finds the existing codebase (`CodebaseScanStage` resolution order):**

The stage resolves which directory to scan using this 3-tier priority:
1. **Explicit `scanRoot` parameter** — used in tests to inject a custom path
2. **`generated/latest.json` pointer** — reads the `outputDir` of the most recent successful workflow run. This is how Brownfield automatically finds the Greenfield output without needing a workflowId
3. **`input.outputDir/src`** — fallback to the current run's output directory

**`generated/latest.json` schema** (written by OrchestratorEngine after every run):
```json
{
  "workflowId": "wf-abc123",
  "scenarioType": "GREENFIELD",
  "outputDir": "generated/wf-abc123",
  "completedAt": "2025-06-15T09:00:00Z",
  "outcome": "SUCCESS"
}
```

**What CodebaseScan surfaces:**
```
Impacted files:
  MODIFY  src/url-shortener/models/Url.ts          (add customAlias field)
  MODIFY  src/url-shortener/services/UrlService.ts  (alias validation, collision check)
  MODIFY  src/url-shortener/db/SqliteAdapter.ts     (custom_alias column, findByCustomAlias)
  MODIFY  src/url-shortener/routes/urlRoutes.ts     (accept customAlias in POST body)

Breaking changes: 0
Safe to reuse:    tests/helpers/MockDatabaseAdapter.ts
```

**Validation gates:**
- Codebase scan exit gate: impact report must list at least one impacted file before architecture proceeds
- Human approval before IMPLEMENTATION: engineer reviews exact files that will change
- Regression test requirement: PolicyGuardrails enforces at least one test file in implementation output

---

## Scenario 3: Ambiguous — Handle Unclear Requirements

**Requirement:**
> Make the URL shortener service more reliable.

**What this demonstrates:**
- CR#1 Ambiguity detection — `RequirementsStage` detects that "more reliable" has multiple valid interpretations with significantly different implementation scope
- CR#4 Controlled autonomy — the orchestrator **cannot proceed** without human input; it surfaces interpretations and waits
- CR#4 Human approval at requirements stage — engineer selects one interpretation before any downstream stages run
- CR#4 Dynamic sub-DAG — the DAG for stages 2–7 is the same structure as greenfield, but the implementation is scoped to the chosen interpretation
- CR#7 Engineer owns the decision — no autonomous assumption is made about what "reliable" means

**The three interpretations surfaced by ClarificationAgent:**

| # | Title | Scope | Complexity |
|---|---|---|---|
| 1 | Operational Reliability | Rate limiting + circuit breaker + `/health` endpoint | LOW |
| 2 | Data Layer Reliability | DB connection pooling + retry logic + read consistency | MEDIUM |
| 3 | Functional Reliability | Idempotent URL creation + duplicate detection + consistency guarantees | HIGH |

**Approval checkpoint output (terminal):**
```
────────────────────────────────────────────────────────────
  APPROVAL REQUIRED
────────────────────────────────────────────────────────────
  Stage   : REQUIREMENTS
  Priority: HIGH
  Action  : Multiple interpretations found — select the correct
            interpretation before proceeding
────────────────────────────────────────────────────────────

  [A]pprove / [R]eject / [D]efer?
```

**Or via the dashboard:** A modal appears with the three interpretations. The engineer clicks Approve to proceed with the recommended interpretation, or types a comment specifying a different one.

**Why this matters:**
This scenario proves the system enforces human governance on ambiguous requirements. An autonomous system that guessed interpretation #1 and implemented rate limiting might be completely wrong if the customer actually meant database reliability. The orchestrator detects the ambiguity, halts, and escalates — exactly the "controlled autonomy" the assessment requires.

**DAG execution order — 3 approval gates in the Ambiguous scenario:**
```
REQUIREMENTS ← Approval #1 (HIGH): human selects interpretation
    ↓ ↘
RISK_ASSESSMENT  ARCHITECTURE   ← both run after interpretation is chosen
         ↓ ↙
    IMPLEMENTATION ← Approval #2 (HIGH): human reviews completed architecture
                                          before any code is written
         ↓
      TESTING → DOCUMENTATION
         ↓
    RELEASE_GATE ← Approval #3 (CRITICAL): final sign-off
```

The Ambiguous scenario has **one more approval gate than Greenfield** because the requirement itself must be clarified before architecture can proceed. In Greenfield, Requirements runs automatically; in Ambiguous it pauses for human interpretation selection.

---

## Cross-Scenario: What the Orchestrator Tracks for Every Run

Regardless of which scenario runs, the following are always produced:

### Audit Log (`audit-logs/workflow-audit-<workflowId>.jsonl`)
Every state transition is recorded as a structured JSON event:
```jsonl
{"timestamp":"...","eventType":"WORKFLOW_STARTED","metadata":{"scenarioType":"GREENFIELD",...}}
{"timestamp":"...","eventType":"STAGE_STARTED","metadata":{"nodeId":"requirements",...}}
{"timestamp":"...","eventType":"APPROVAL_REQUESTED","metadata":{"priority":"HIGH",...}}
{"timestamp":"...","eventType":"APPROVAL_DECIDED","metadata":{"decision":"APPROVED",...}}
{"timestamp":"...","eventType":"STAGE_COMPLETED","metadata":{"artifacts":1,"decisions":2,...}}
{"timestamp":"...","eventType":"WORKFLOW_COMPLETED","metadata":{"outcome":"SUCCESS",...}}
```

### Decision Lineage (`audit-logs/context/<workflowId>.json`)
Every agent decision recorded with rationale:
```json
{
  "decisions": [
    {
      "stageId": "ARCHITECTURE",
      "description": "Technology stack selection",
      "rationale": "TypeScript + SQLite for zero-dependency local setup",
      "alternatives": ["Python/FastAPI", "Go + Redis"],
      "tradeOffs": ["SQLite limits horizontal write scaling"]
    }
  ]
}
```

### Reliability Metrics (printed at workflow end)
```
  Outcome  : SUCCESS
  Duration : 47.3s
  Stages   : 7/7 succeeded
  Retries  : 0
  Decisions: 14 recorded
  Audit log: audit-logs/workflow-audit-wf-abc123.jsonl
```
