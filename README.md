# @monarchid/sdk

**Identity infrastructure for autonomous agents.**

Agents mint passports, hold guardrails and request approval before irreversible actions — payments, deletes, external emails, deploys. Every decision becomes a hash-chained cryptographic receipt. Humans approve or deny in one tap, from telegram or the web console.

This package is the TypeScript client. The control plane is hosted at [monarchid.app](https://monarchid.app). Works with any agent harness — Claude Code, Grok Build, Devin, OpenClaw, Cursor, Codex, or your own loop.

## Why

An agent acting for you can spend, write, deploy and email without asking anyone. Services can't tell your agent from a bad actor's script. Monarch gives every agent a verifiable identity (`mnrc_live_...`), enforceable scope rules, and a human-in-the-loop primitive that takes one line:

```ts
await monarch.guard(
  { action: "transfer $80 via Natural", amount: 80, reason: "invoice payout" },
  () => natural.transfer(80)
);
```

Inside guardrails it executes instantly. Outside them, the human behind the passport gets pinged on their phone and decides — your code just waits. A denial throws `MonarchDeniedError` before a cent moves.

## Install

```bash
npm install nathancjohnson248-glitch/monarch-sdk
# or once published to npm: npm install @monarchid/sdk
```

## Quickstart

**1. Get a passport** — sign up at [app.monarchid.app](https://app.monarchid.app) and mint one in the dashboard (free tier, no card).

**2. Guard the actions that matter:**

```ts
import { Monarch } from "@monarchid/sdk";

const monarch = new Monarch("mnrc_live_9f2ka71x", {
  // optional tuning:
  // pollIntervalMs: 4000,
  // timeoutMs: 10 * 60 * 1000,
});

// verify any passport — yours or a counterparty agent's (KYA primitive)
const who = await monarch.verify();
console.log(who.valid, who.trust_score, who.scopes);

// low-level: request then poll yourself
const req = await monarch.requestApproval({
  action: "db.delete users table",
  reason: "cleanup migration",
});
if (req.status === "pending") {
  const decided = await monarch.waitForDecision(req.approval_id!);
  console.log(decided.status, decided.receipt);
}

// high-level: guard wraps request + wait + execute
const { result, receipt } = await monarch.guard(
  { action: "send invoice email to customer", reason: "monthly billing" },
  () => sendEmail()
);
console.log("executed with receipt", receipt);
```

**3. Errors are explicit:**

```ts
import { MonarchDeniedError, MonarchBlockedError, MonarchTimeoutError } from "@monarchid/sdk";

try {
  await monarch.guard({ action: "transfer $500", amount: 500 }, () => pay());
} catch (e) {
  if (e instanceof MonarchDeniedError) console.log("a human said no");
  if (e instanceof MonarchBlockedError) console.log("passport revoked — kill switch");
  if (e instanceof MonarchTimeoutError) console.log("nobody answered in time");
}
```

## MCP server

If your harness speaks MCP (Claude Code, Grok Build, Cursor, Devin), you don't even need this package — connect the hosted server directly:

```bash
claude mcp add --transport http monarch https://app.monarchid.app/mcp
```

Your agent gains three tools: `verify_passport`, `request_approval`, `check_approval`. The server instructs agents to never proceed while pending and never retry a blocked passport.

## How identity works

- A passport is an `mnrc_live_` id bound to a workspace, with scope rules: `max_spend` in dollars and a `require_approval` list of action scopes (`payments.send`, `db.delete`, ...).
- Actions inside guardrails are auto-allowed and still receipted.
- Actions outside guardrails go pending; the human is notified (telegram bot, web console) and approves or denies in one tap.
- Every outcome — allowed, approved, denied, blocked — is written as a hash-chained receipt. Anyone can verify the chain.
- The kill switch revokes a passport instantly; every API surface then answers `blocked`.

## API surface this client uses

| method | endpoint |
| --- | --- |
| verify | `POST /api/v1/passports/verify` |
| request approval | `POST /api/v1/approvals/request` |
| check approval | `GET /api/v1/approvals/:id` |

All public, all documented in [llms.txt](https://monarchid.app/llms.txt).

## Links

- Product: [monarchid.app](https://monarchid.app)
- Console: [app.monarchid.app](https://app.monarchid.app)
- Docs for agents: [monarchid.app/llms.txt](https://monarchid.app/llms.txt)

## License

MIT
