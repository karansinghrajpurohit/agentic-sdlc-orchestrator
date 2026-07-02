# Agentic SDLC Orchestrator

**Author:** KaranSingh Rajpurohit

An AI-powered system that transforms a natural language requirement into production-ready code through a fully orchestrated Software Development Lifecycle (SDLC) pipeline — with human approval gates, policy guardrails, self-healing tests, and audit-grade observability.

---

## What It Does

You give it a requirement. It runs the full SDLC autonomously:

```
Requirement → Requirements Analysis → Risk Assessment + Architecture (parallel)
           → [Human Approval] → Code Generation → Testing (self-healing)
           → Documentation → [Human Approval: Release Checklist] → Done
```

All generated output (source code, tests, docs) is written to an **isolated folder per run** — `generated/<workflowId>/` — never mixed with the orchestrator's own code.

---

## Architecture

**Two layers:**
1. **Orchestrator** (`src/orchestrator/`) — the primary system. DAG-based SDLC automation with 9 LLM agents, human approval gates, policy guardrails, retry/rollback, and audit-grade observability.
2. **URL Shortener** (`src/url-shortener/`) — a hand-built reference implementation used only for the pre-built unit/integration tests. All scenarios generate their own code into `generated/<workflowId>/`. The Brownfield scenario reads `generated/latest.json` to find the previous Greenfield run's output and enhances that — it never touches `src/url-shortener/`.

See [docs/architecture.md](docs/architecture.md) for the full component map, DAG model, and design decisions.

---

## Prerequisites

- Node.js 20+
- Either an Anthropic API key **or** AWS credentials with Bedrock access

---

## Setup

```bash
# 1. Install dependencies
npm install

# 2. Configure environment
cp .env.example .env
# Edit .env — choose ONE of the options below:
```

**Option A — Direct Anthropic API:**
```env
LLM_PROVIDER=anthropic
ANTHROPIC_API_KEY=sk-ant-...your-key...
```

**Option B — Amazon Bedrock (uses existing AWS credentials):**
```env
LLM_PROVIDER=bedrock
AWS_REGION=us-west-2
```
AWS credentials are resolved automatically from env vars, `~/.aws/credentials`, or an instance role. Ensure `claude-sonnet-4-6` model access is enabled in Bedrock for your region.

```bash
# 3. Verify TypeScript compiles
npm run build
```

---

## Running the Scenarios

### Dashboard (Recommended — visual real-time execution)

```bash
npm run scenario:dashboard
# Open http://localhost:4000
```

Select a scenario, click **Run Scenario**, and watch the DAG execute live. Approval checkpoints become interactive modal buttons showing the prior stage output so you can review before deciding.

---

### Scenario 1: Greenfield — Build from scratch

```bash
npm run scenario:greenfield
```

Generates a complete URL shortener service from zero into `generated/<workflowId>/`.

**Approval gates:**
1. After Architecture completes → review design before code generation
2. After Release Readiness report → final go/no-go decision

---

### Scenario 2: Brownfield — Enhance existing code

```bash
npm run scenario:brownfield
```

Adds custom alias support to the existing generated service. Scans `generated/latest.json` to find the previous run's output, runs impact analysis, then makes targeted changes.

**Approval gate:** After impact analysis → review which files will change before any modification

---

### Scenario 3: Ambiguous — Handle vague requirements

```bash
npm run scenario:ambiguous
```

Requirement: *"Make it more reliable"* — intentionally vague. The orchestrator surfaces 3 distinct interpretations and halts until the engineer selects one.

**Approval gates:**
1. After Requirements → pick which interpretation to implement
2. After Architecture → review design before code generation
3. After Release Readiness → final sign-off

---

### Non-interactive (skip approval prompts)

```bash
AUTO_APPROVE=true npm run scenario:greenfield
```

---

## Generated Output

Every workflow run creates an isolated folder:

```
generated/
├── latest.json                ← points to the most recent run (Brownfield uses this)
└── wf-<workflowId>/
    ├── src/                   ← generated source code
    ├── tests/                 ← generated test files
    └── docs/
        ├── api-spec.yaml      ← OpenAPI 3.0 spec
        ├── api-spec.md        ← API reference
        ├── setup-instructions.md
        └── release-readiness.md   ← review this before approving the release gate
```

The terminal prints the exact path at workflow end:
```
  Output   : ./generated/wf-abc123
```

---

## Running Tests

```bash
npm test                  # all tests
npm run test:unit         # unit tests only
npm run test:integration  # integration tests only
npm run test:coverage     # with coverage report
```

---

## Audit Logs

Every workflow run produces structured audit artifacts:

| File | Contents |
|---|---|
| `audit-logs/workflow-audit-<id>.jsonl` | Append-only JSONL — every state transition, approval decision, retry, rollback, policy violation |
| `audit-logs/context/<id>.json` | Decision lineage — every agent decision with rationale, alternatives, and trade-offs |

---

## Documentation

| Document | Description |
|---|---|
| [docs/scenarios.md](docs/scenarios.md) | Three scenarios — decomposition, orchestration, validation for each |
| [docs/architecture.md](docs/architecture.md) | Component map, DAG model, state machine, SOLID mapping, output isolation |
| [docs/orchestration-model.md](docs/orchestration-model.md) | Entry/exit gates, parallel paths, approval timing, self-healing loop, re-planning |
| [docs/engineering-summary.md](docs/engineering-summary.md) | Plan, rationale, risks, trade-offs, assumptions, limitations, future enhancements |
| [docs/api-spec.yaml](docs/api-spec.yaml) | OpenAPI 3.0 spec for the URL shortener API |
