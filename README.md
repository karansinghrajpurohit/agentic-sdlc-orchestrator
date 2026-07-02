# Agentic SDLC Orchestrator — URL Shortener

An agentic system that automates the full software development lifecycle — requirements analysis, architecture design, code generation, testing, documentation, and release readiness — to build a production-quality URL shortener service.

> **Assessment**: Agentic-Proficient Software Engineering — Schwab

---

## Architecture

See [docs/architecture.md](docs/architecture.md) for the full architecture overview.

**Two systems:**
1. **Orchestrator** (`src/orchestrator/`) — the primary deliverable. DAG-based SDLC automation with LLM agents, human approval gates, policy guardrails, retry/rollback, and audit-grade observability.
2. **URL Shortener** (`src/url-shortener/`) — the artifact the orchestrator produces. REST API with analytics, rate limiting, and custom aliases.

---

## Prerequisites

- Node.js 20+
- An Anthropic API key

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
AWS credentials are resolved automatically from `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` env vars, `~/.aws/credentials`, or an instance role. Ensure `claude-sonnet-4-6` model access is enabled in Bedrock for your region.

```bash
# 3. Verify TypeScript compiles
npm run build
```

---

## Running the Three Scenarios

Each scenario demonstrates a different dimension of the orchestrator.

### Scenario 1: Greenfield
Build the URL shortener from scratch.

```bash
npm run scenario:greenfield
```

What you'll see:
- Requirements decomposition into tasks
- Parallel Risk Assessment + Architecture execution
- **Approval prompt**: review architecture before code generation starts
- Code generation via LLM → PolicyGuardrails validation → disk write
- Jest test execution
- Documentation generation
- **Approval prompt**: final release gate sign-off

### Scenario 2: Brownfield
Add custom alias support to the existing service.

```bash
npm run scenario:brownfield
```

What you'll see:
- Codebase scan of existing source files
- Impact analysis: which files must change
- **Approval prompt**: approve modifications to existing code
- Incremental code generation (delta only)
- Regression + new feature tests

### Scenario 3: Ambiguous
"Make it more reliable" — intentionally vague.

```bash
npm run scenario:ambiguous
```

What you'll see:
- Ambiguity detection at requirements stage
- 3 distinct interpretations surfaced
- **Approval prompt**: you pick which interpretation to implement
- Orchestrator builds the sub-DAG for your chosen interpretation

### Scenario 4: Dashboard (Visual)
Watch the DAG execute live in a browser. Approval gates become interactive modal buttons.

```bash
npm run scenario:dashboard
# Open http://localhost:4000
```

What you'll see:
- Real-time DAG with nodes lighting up as each stage transitions state
- Parallel stages shown side-by-side at the same level
- Approval checkpoint modal — click Approve/Reject/Defer instead of terminal prompts
- Live metrics sidebar: success rate, retries, duration
- Streaming audit log panel

### Non-interactive demo (skip approval prompts)

```bash
AUTO_APPROVE=true npm run scenario:greenfield
```

---

## Running the URL Shortener Service Directly

```bash
# Start the server
npx ts-node src/url-shortener/server.ts

# Create a short URL
curl -X POST http://localhost:3000/api/urls \
  -H "Content-Type: application/json" \
  -d '{"originalUrl": "https://example.com/very/long/path"}'

# Redirect (follow redirect)
curl -L http://localhost:3000/<shortCode>

# Analytics
curl http://localhost:3000/api/urls/<shortCode>/analytics
```

---

## Running Tests

```bash
# All tests
npm test

# Unit tests only
npm run test:unit

# Integration tests only
npm run test:integration

# With coverage report
npm run test:coverage
```

---

## Generated Output

Every workflow run creates an isolated output folder:

```
generated/
├── latest.json            ← points to the most recent run (used by Brownfield)
└── wf-<workflowId>/
    ├── src/               ← generated source code
    ├── tests/             ← generated tests
    └── docs/
        ├── api-spec.yaml
        ├── api-spec.md
        ├── setup-instructions.md
        └── release-readiness.md
```

When the **Release Gate approval** modal appears, open `generated/<workflowId>/docs/release-readiness.md` to review the checklist before clicking Approve or Reject.

The terminal prints the exact path at workflow end:
```
  Output   : C:\...\url-shortener-agent\generated\wf-abc123
```

---

## Audit Logs

Every workflow run produces an append-only JSONL audit log:

```
audit-logs/workflow-audit-<workflowId>.jsonl
```

Each line is a structured JSON event: stage transitions, approval decisions, retries, rollbacks, policy violations, and re-planning events. All events carry workflow and trace correlation IDs.

---

## Decision Lineage

Every agent decision (why SQLite, why base62, which ambiguity interpretation) is recorded to:

```
audit-logs/context/<workflowId>.json
```

The lineage includes description, rationale, alternatives considered, and trade-offs for every decision made during the workflow.

---

## Documentation

| Document | Description |
|---|---|
| [docs/scenarios.md](docs/scenarios.md) | Three scenarios — decomposition, orchestration, validation for each |
| [docs/architecture.md](docs/architecture.md) | Component map, DAG model, state machine, SOLID mapping |
| [docs/orchestration-model.md](docs/orchestration-model.md) | Entry/exit gates, parallel paths, approval checkpoints, resilience flow, re-planning |
| [docs/engineering-summary.md](docs/engineering-summary.md) | Plan, rationale, risks, trade-offs, assumptions, limitations |
| [docs/api-spec.yaml](docs/api-spec.yaml) | OpenAPI 3.0 spec — static baseline (also generated at runtime by DocumentationStage) |
| `docs/release-readiness.md` | Release checklist (generated by ReleaseReadinessStage at runtime) |
