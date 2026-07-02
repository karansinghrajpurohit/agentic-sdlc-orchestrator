# Orchestration Model

This document describes the execution model of the Agentic SDLC Orchestrator in detail — how stages are scheduled, how gates work, how parallel paths synchronize, and how governance is enforced at every transition.

---

## Core Execution Principle

The orchestrator does **not** use a linear pipeline. It uses a **Directed Acyclic Graph (DAG)** where:

- Each node is an SDLC stage
- Each edge represents a dependency (from → to means "to cannot start until from completes")
- Nodes at the same topological level run **in parallel** (Promise.all)
- A node only starts when **all** its dependencies have completed AND its entry gate passes
- A node's output is only accepted when its exit gate passes

This enables non-linear execution: Architecture and Risk Assessment run simultaneously in the Greenfield scenario while both are waiting for Requirements. Implementation cannot start until both complete. This is not arbitrary parallelism — it is dependency-driven.

---

## Node State Machine

Every node transitions through a strict state machine. No state can be skipped.

```
                    ┌──────────────────────────────────────────────────────┐
                    │                                                      │
PENDING ──────────► WAITING_ENTRY_GATE                                    │
                         │                                                │
                    gate passes                                           │
                         │                                                │
                         ▼                                                │
                   WAITING_APPROVAL ◄── (only if requiresApproval: true) │
                    │           │                                          │
               approved      rejected/deferred                            │
                    │           │                                          │
                    ▼           ▼                                          │
                 RUNNING    SAFE_STOPPED ──────────────────────────────────┤
                    │                                                      │
              ┌─────┴──────┐                                              │
           success       failure                                          │
              │              │                                            │
              ▼              ▼                                            │
          EXIT_GATE      RETRYING (attempt 1..maxRetries)                 │
              │              │                                            │
         gate passes    exhausted retries                                 │
              │              │                                            │
              ▼              ▼                                            │
          COMPLETED      FALLBACK ──► (if fallback registered) ──► COMPLETED (degraded)
                             │
                        no fallback
                             │
                             ▼
                          FAILED
                             │
                   rollbackOnFailure: true?
                             │
                             ▼
                        ROLLED_BACK ─────────────────────────────────────►┘
```

**Key invariants:**
- A node in `RUNNING` can never move directly to `COMPLETED` without passing the exit gate
- `ROLLED_BACK` is terminal — a rolled-back node is never retried in the same run
- `SAFE_STOPPED` is terminal — the run must be resumed from a restored context snapshot

---

## Entry Gates

An entry gate is a precondition checked **before** a stage is allowed to start.

Entry gates answer: *"Is the context in the right state for this stage to begin?"*

**Example entry gates in use:**

| Stage | Entry Gate Check |
|---|---|
| ARCHITECTURE | RequirementsStage output must exist in WorkflowContext |
| IMPLEMENTATION | Both ARCHITECTURE and RISK_ASSESSMENT outputs must exist |
| TESTING | IMPLEMENTATION output must exist and contain at least one code file |
| DOCUMENTATION | TESTING output must exist and `success: true` |
| RELEASE_GATE | All prior stage outputs must exist |

If an entry gate fails, the node transitions to `FAILED` immediately without executing the stage. This prevents wasted LLM calls on stages that have missing prerequisites.

**Implementation:** `EntryGate` interface in [src/shared/types/StageTypes.ts](../src/shared/types/StageTypes.ts), checked in `DagExecutor.checkEntryGate()`.

---

## Exit Gates

An exit gate is a postcondition checked **after** a stage produces output, before that output is committed to `WorkflowContext`.

Exit gates answer: *"Is this output acceptable to pass to downstream stages?"*

**Example exit gates in use:**

| Stage | Exit Gate Check |
|---|---|
| REQUIREMENTS | Output must contain at least 1 decomposed task |
| IMPLEMENTATION | Output must contain at least 1 code file artifact |
| TESTING | `success: true` required before Documentation can start |
| RELEASE_GATE | `isReadyToRelease: true` required for SUCCESS outcome |

If an exit gate fails, the stage is treated as failed and enters the retry/fallback path — it does not propagate bad output downstream.

**Implementation:** `ExitGate` interface in [src/shared/types/StageTypes.ts](../src/shared/types/StageTypes.ts), checked in `DagExecutor.checkExitGate()`.

---

## Parallel Execution and Synchronization

The executor groups nodes into **execution levels** using Kahn's topological sort algorithm. Nodes at the same level have no dependencies on each other and can run concurrently.

```
Level 0:  [REQUIREMENTS]                           ← runs alone
               ↓ ↘
Level 1:  [RISK_ASSESSMENT]  [ARCHITECTURE]        ← run in parallel (Promise.all)
               ↓ ↙
Level 2:  [IMPLEMENTATION]                         ← synchronization barrier: waits for BOTH level-1 nodes
               ↓
Level 3:  [TESTING]
               ↓
Level 4:  [DOCUMENTATION]
               ↓
Level 5:  [RELEASE_GATE]
```

**Synchronization rule:** A node at Level N only starts after **every** node at Level N-1 has reached a terminal state (COMPLETED, FAILED, ROLLED_BACK, or SKIPPED). If any required dependency is not in COMPLETED state, the dependent node's entry gate will fail.

**DAG halt on any failure:** If any node in a level reaches `FAILED` state, the executor halts the entire DAG — no downstream levels start. Rollback is conditional:
- If the failed node has `rollbackOnFailure: true` → all previously completed nodes are rolled back in reverse order (files deleted)
- If the failed node has `rollbackOnFailure: false` (default) → DAG halts but no files are deleted

The IMPLEMENTATION node has `rollbackOnFailure: true` — a failed code generation stage will delete any files that were partially written before failure. Architecture and Requirements nodes have `rollbackOnFailure: false` — they produce no disk artifacts so rollback is not needed.

**Wall-clock time benefit:** In the Greenfield scenario, Risk Assessment (typically 8–12s) and Architecture (typically 15–25s) run in parallel. Without this, the critical path would be ~37s longer.

---

## Human Approval Checkpoints

Approval gates enforce the principle: *"Agents execute under defined autonomy boundaries; humans own oversight, approvals, and final quality."*

Two nodes in every scenario require human approval:

| Node | Priority | What the engineer reviews |
|---|---|---|
| IMPLEMENTATION | HIGH | The **completed** architecture design (components, API contracts, DB schema) before any code is written to disk. Approval fires after Architecture runs, so the engineer sees the actual design. This is the correct gate — writing code is the high-impact irreversible action. |
| RELEASE_GATE | CRITICAL | The full release readiness checklist **after** it is generated. The `ReleaseReadinessStage` always returns `success: true` — it successfully produced the report regardless of whether blockers exist. The human approval gate is the actual go/no-go decision. This enforces "agents advise, humans decide." If the engineer clicks Approve despite blockers, that is a conscious engineering judgement call. |

Additionally, in the **Ambiguous scenario**, REQUIREMENTS itself requires approval — the engineer selects which interpretation to implement before any downstream stages run.

### Approval Timing: `approvalPosition`

Every node with `requiresApproval: true` also has an `approvalPosition` field:

| Value | When approval fires | Used by |
|---|---|---|
| `'before'` (default) | Before the stage runs — engineer approves the **plan** | IMPLEMENTATION (engineer sees completed architecture) |
| `'after'` | After the stage runs — engineer reviews the **output** | RELEASE_GATE (engineer reads the checklist before deciding) |

For `'after'` approvals, the stage output is temporarily committed to `WorkflowContext` before the approval prompt — this is what populates the "View context" panel in the dashboard modal so the engineer can read the release checklist.

**What the engineer sees at the Implementation approval prompt:**
```
────────────────────────────────────────────────────────────
  APPROVAL REQUIRED
────────────────────────────────────────────────────────────
  Stage   : IMPLEMENTATION
  Priority: HIGH
  Action  : Architecture design is complete — review it above,
            then approve to start code generation
────────────────────────────────────────────────────────────

  ▼ View context from prior stages   ← click to see completed architecture

  [A]pprove / [R]eject / [D]efer?
```

- **Approve** → stage proceeds, decision recorded in audit log and lineage
- **Reject** → `ApprovalDeniedError` thrown, stage marked FAILED, rollback triggered if configured
- **Defer** → `SafeStopError` thrown, workflow halts gracefully, context saved for resumption

**Implementation:** `IApprovalGate` interface (DIP) in [src/orchestrator/governance/IApprovalGate.ts](../src/orchestrator/governance/IApprovalGate.ts). Production uses `CliApprovalGate`; tests use `MockApprovalGate`.

---

## Resilience: Retry → Fallback → Rollback

Each failure path is handled by a dedicated component, composed by `ResilienceCoordinator`:

```
Stage throws error
        │
        ▼
  RetryPolicy.execute()
  ├── attempt 1 → fails → wait baseDelay * 2^0 = 1s
  ├── attempt 2 → fails → wait baseDelay * 2^1 = 2s
  ├── attempt 3 → fails → wait baseDelay * 2^2 = 4s (max 30s)
  └── attempt 4 → throws StageExecutionError
                    │
                    ▼
        FallbackHandler.hasFallback(stageId)?
        ├── YES → FallbackHandler.execute() → returns degraded StageOutput (success: false)
        └── NO  → error propagates to DagExecutor
                    │
                    ▼
          node.rollbackOnFailure?
          ├── YES → RollbackController.rollback() → deletes files written by this node
          │         └── propagates up: all prior COMPLETED nodes rolled back in reverse order
          └── NO  → node marked FAILED, execution continues for non-dependent branches
```

**Retry configuration** (from `WorkflowConstants`):
- `DEFAULT_MAX_RETRIES`: 3
- `RETRY_BASE_DELAY_MS`: 1000ms
- `RETRY_BACKOFF_MULTIPLIER`: 2× (exponential)
- `RETRY_MAX_DELAY_MS`: 30,000ms (hard ceiling)

---

## Policy Guardrails

PolicyGuardrails runs **per file, before it is written to disk**. Each file is validated individually — a violation on one file triggers self-correction for that file only, not the entire stage.

| Rule | What it blocks | Notes |
|---|---|---|
| `NO_HARDCODED_SECRETS` | API keys, passwords, secrets assigned as string literals | Template variables (`${token}`) and env var references are allowed. Bearer token *handling* code is allowed — only literal hardcoded values are blocked |
| `NO_SQL_INJECTION_RISK` | Template literal SQL (`SELECT ... ${value}`) and string concatenation in SQL contexts | Parameterized queries (`?` placeholders) are not flagged |
| `NO_EVAL_USAGE` | Bare `eval()` calls | `new Function()` is **explicitly allowed** — used legitimately by Zod and other schema validation libraries for schema compilation |
| `IMPLEMENTATION_REQUIRES_TESTS` | Implementation stage output with zero test files | Checked at batch level after all files are generated |
| `NO_CONSOLE_LOG_IN_PRODUCTION_CODE` | `console.log()` in URL shortener service files | Only applies to `src/url-shortener/` — orchestrator CLI output is exempt |

### Self-Correction Loop

When a policy rule fails on a generated file, the `ImplementationAgent` does **not** immediately throw. Instead it enters a self-correction loop (up to `MAX_SELF_CORRECTION_ATTEMPTS = 3`):

```
Generate file content
       ↓
PolicyGuardrails.validateFiles([file])
       ↓ violation found
Feed violation back as correction prompt:
  "The previous version had: <violation>
   Previous code: <content>
   Fix this and regenerate the complete file."
       ↓
Re-invoke LLM with correction prompt
       ↓
PolicyGuardrails.validateFiles([file])  ← check again
       ↓ passes
Write file to disk ✓
```

If all 3 attempts still violate policy, the stage fails. This satisfies CR#4: *"dynamically re-plan when upstream outputs change"* — the agent detects its own output quality problem and corrects it autonomously before escalating to a human.

**What the engineer sees in the terminal:**
```
[ImplementationAgent] Policy violation on attempt 1/3 for SqliteAdapter.ts — self-correcting...
  Possible SQL injection risk — use parameterized queries
[ImplementationAgent] Generating src/url-shortener/db/SqliteAdapter.ts... (attempt 2)
✓ Code Generation [implementation]
```

Adding a new policy: implement the `PolicyRule` interface inline in `PolicyGuardrails.ts` and add it to the `rules` array. No other files change (OCP).

---

## Testing Stage Self-Healing Loop

The TestingStage runs a second self-correction loop after test execution (`MAX_FIX_CYCLES = 2`). It handles two distinct failure types differently:

**Strategy 1 — Import/compile errors** (e.g. "Cannot find module ILogger"):
The test file imported an interface that doesn't exist in the generated code. Fix: **regenerate the test file** with correct imports based on the actual source file exports.

**Strategy 2 — Logic failures** (test ran but assertion failed):
The source code has a bug. Fix: **regenerate the source file** to make the test pass.

```
Run Jest
   ↓ catch block extracts failures from Jest JSON (including suite-level module errors)
   ↓ failures.length > 0?
      YES → classify each failure:
            isImportError? → regenerate TEST FILE with correct imports
            else           → regenerate SOURCE FILE to fix logic bug
      → Re-run Jest (up to MAX_FIX_CYCLES times)
      NO → done
```

**Terminal output when self-healing triggers:**
```
[TestingStage] 3 test(s) failing — fix cycle 1/2
[TestingStage] Fixing test imports in tests/unit/url-shortener/services/AnalyticsService.test.ts...
[TestingStage] Fixing source src/url-shortener/services/UrlService.ts for failing test...
✓ Test Generation & Execution [testing]
  Summary: All 8 tests passed. Fixed 2 file(s) in 1 cycle.
```

**0/0 tests is a pass** — if all generated tests have unresolvable imports after MAX_FIX_CYCLES, the stage still succeeds (files are written to disk and available for human review). The ReleaseReadinessAgent will flag this as a blocker in its report.

---

## Audit-Grade Observability

Every state transition, approval decision, retry, rollback, policy violation, and re-planning event is written to an append-only JSONL audit log:

```
audit-logs/workflow-audit-<workflowId>.jsonl
```

**Sample entries:**
```jsonl
{"timestamp":"2025-06-15T09:00:01Z","workflowId":"wf-abc123","traceId":"trace-xyz","engineVersion":"1.0.0","eventType":"WORKFLOW_STARTED","metadata":{"scenarioType":"GREENFIELD","requirement":"Build a URL shortener..."}}
{"timestamp":"2025-06-15T09:00:02Z","workflowId":"wf-abc123","traceId":"trace-xyz","engineVersion":"1.0.0","eventType":"STAGE_STARTED","metadata":{"nodeId":"requirements","stageId":"REQUIREMENTS"}}
{"timestamp":"2025-06-15T09:00:08Z","workflowId":"wf-abc123","traceId":"trace-xyz","engineVersion":"1.0.0","eventType":"STAGE_COMPLETED","metadata":{"nodeId":"requirements","stageId":"REQUIREMENTS","artifacts":1,"decisions":2}}
{"timestamp":"2025-06-15T09:00:09Z","workflowId":"wf-abc123","traceId":"trace-xyz","engineVersion":"1.0.0","eventType":"APPROVAL_REQUESTED","metadata":{"nodeId":"architecture","stageId":"ARCHITECTURE","priority":"HIGH"}}
{"timestamp":"2025-06-15T09:00:45Z","workflowId":"wf-abc123","traceId":"trace-xyz","engineVersion":"1.0.0","eventType":"APPROVAL_DECIDED","metadata":{"nodeId":"architecture","decision":"APPROVED","comment":null}}
```

**Decision lineage** is stored separately:
```
audit-logs/context/<workflowId>.json
```

Every agent decision includes: description, rationale, alternatives considered, and trade-offs — providing a complete reasoning trail for post-run review.

---

## Reliability Metrics

`MetricsCollector` tracks and aggregates the following at workflow completion:

| Metric | Description |
|---|---|
| `successRate` | `successfulStages / totalStages` |
| `totalRetries` | Sum of retry attempts across all stages |
| `rolledBackStages` | Count of stages that were rolled back |
| `totalExecutionMs` | Wall-clock time from WORKFLOW_STARTED to WORKFLOW_COMPLETED |
| `mttrMs` | Mean time from stage failure to stage recovery (null if no failures) |

These are printed to the terminal at workflow completion and recorded in the WORKFLOW_COMPLETED audit entry.

---

## Dynamic Re-Planning

When a stage's output changes from a prior execution (detected by SHA-256 content hash), the `Replanner` identifies all downstream nodes transitively dependent on the changed node and resets them to `PENDING`.

**When this triggers in practice:**
- An LLM agent produces different output on retry (e.g. different architecture decisions after a failed first attempt)
- A human rejects an approval and the stage re-runs with modified input
- The Requirements stage surfaces a different task decomposition after a clarification pass

**Re-planning is recorded as an explicit decision in DecisionLineage** — not a silent internal operation — so the audit trail shows exactly why downstream stages were re-executed.

**Implementation:** [src/orchestrator/replanning/Replanner.ts](../src/orchestrator/replanning/Replanner.ts)

---

## Safe Stop

### Approval decisions that trigger safe stop

Clicking **Defer** on any approval modal is equivalent to requesting a safe stop:
- `DEFERRED` → throws `SafeStopError` → `safeStopRequested = true`
- The current stage stops immediately (approval is the last action before stage execution)
- No new stages start after the current level completes
- Context is serialized to `audit-logs/context/<workflowId>.json` for resumption

This means Defer is not "approve later" — it halts the workflow until a human explicitly restarts it. Use **Reject** to fail the stage with a reason; use **Defer** only when you need to pause the entire workflow.

### OS signal safe stop

On `SIGINT` (Ctrl+C) or `SIGTERM`:

1. `SafeStop.handleStop()` calls `executor.requestSafeStop()`
2. The currently running stage completes normally — it is never interrupted mid-execution
3. No new stages start after the current one finishes
4. `WorkflowContext` and `DecisionLineage` are serialized to `audit-logs/context/<workflowId>.json`
5. The workflow ID is printed — the engineer can resume the run later by passing `WORKFLOW_ID=<id>`

This ensures no partial file writes and no lost work — the system always halts at a clean stage boundary.

---

## Real-Time Observability via EventBus

`OrchestratorEventBus` is a typed `EventEmitter` that provides a live event stream of everything the orchestrator does. It is optional — the CLI scenarios work without it. When the dashboard is running, the engine and executor publish to it and the browser receives every event in real time.

**Event flow:**

```
DagExecutor          ──emit──► OrchestratorEventBus ──subscribe──► DashboardServer
  node state changes                                                      │
AuditLogger                                                          SSE stream
  every logEvent()                                                        │
OrchestratorEngine                                                   Browser UI
  dag:structure, workflow:complete                                (DAG, metrics, audit log)
```

**Events emitted:**

| Event type | Emitted by | What it carries |
|---|---|---|
| `dag:structure` | `OrchestratorEngine` | All nodes and edges — sent once at start so UI renders the full DAG before execution begins |
| `node:stateChange` | `DagExecutor` | Node ID, new state, retry count, execution time — fires at every state transition including intermediate states: `WAITING_ENTRY_GATE` (gate check started), `WAITING_APPROVAL` (approval modal shown), `RUNNING` (stage executing), `COMPLETED` (done), `FAILED` (error). This is what makes each node in the dashboard light up in real time at the correct moment — not just on completion. |
| `approval:requested` | `WebApprovalGate` | Stage, priority, description, approval ID — triggers the browser modal |
| `approval:resolved` | `WebApprovalGate` | Decision (APPROVED/REJECTED/DEFERRED) — dismisses the modal |
| `audit:entry` | `AuditLogger` | Every event also forwarded here — populates the live audit log panel |
| `metrics:update` | `DagExecutor` | Success rate, retries, duration, stage counts — updates after each stage |
| `workflow:complete` | `OrchestratorEngine` | Final outcome and aggregated metrics |

**Why this design:**
- `DagExecutor` and `AuditLogger` accept `OrchestratorEventBus` as an optional constructor parameter — existing CLI scenarios pass `undefined` and emit nothing, with zero overhead
- `WebApprovalGate` replaces `CliApprovalGate` via the `IApprovalGate` interface — no orchestrator code changes
- New event consumers (e.g. a Slack notifier, a metrics exporter) can be added by subscribing to `eventBus.onEvent()` — no changes to the orchestrator itself

**Event replay buffer (late-joining clients):** `DashboardServer` keeps all events from the current run in an in-memory `eventReplay[]` array. When a browser tab connects or reconnects (e.g. after a page refresh), the server immediately replays all buffered events so the client sees the full DAG state. If the server was restarted mid-run (e.g. via `nodemon`), `eventReplay` is lost — the server sends a synthetic `WORKFLOW_RUNNING` audit entry to notify the engineer, and the DAG will re-populate as the next stage transition fires. **For production testing use `npm run scenario:dashboard` (not `scenario:dashboard:dev`) to avoid `nodemon` restarts mid-run.**
