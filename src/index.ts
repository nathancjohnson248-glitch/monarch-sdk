/**
 * @monarch/sdk — TypeScript client for Monarch, the identity and approval
 * layer for autonomous agents.
 *
 * Agents mint passports, hold guardrails and request approval before
 * irreversible actions. What they do becomes a hash-chained receipt.
 *
 * https://monarchid.app
 */

export type PassportStatus = "live" | "revoked" | "unknown";
export type ApprovalStatus = "pending" | "approved" | "denied" | "auto-allowed" | "blocked";

export interface VerifyResult {
  valid: boolean;
  agent_name?: string;
  trust_score?: number;
  status?: PassportStatus;
  scopes?: {
    max_spend: number;
    require_approval: string[];
  };
  error?: string;
}

export interface ApprovalRequest {
  action: string;
  amount?: number;
  reason?: string;
}

export interface ApprovalResult {
  status: ApprovalStatus;
  approval_id?: string;
  receipt?: string;
  reason?: string;
  error?: string;
}

export interface MonarchOptions {
  /** Base URL of the Monarch control plane. Defaults to production. */
  baseUrl?: string;
  /** Milliseconds between polls when waiting on a human decision. Default 4000. */
  pollIntervalMs?: number;
  /** Maximum milliseconds to wait for a human decision before throwing. Default 10 minutes. */
  timeoutMs?: number;
  /** Custom fetch implementation (testing, edge runtimes). */
  fetchImpl?: typeof fetch;
}

const DEFAULT_BASE_URL = "https://app.monarchid.app";

export class Monarch {
  readonly passportId: string;
  private readonly baseUrl: string;
  private readonly pollIntervalMs: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(passportId: string, options: MonarchOptions = {}) {
    if (!passportId || !passportId.startsWith("mnrc_")) {
      throw new Error("Monarch: a passport id (mnrc_live_...) is required");
    }
    this.passportId = passportId;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "");
    this.pollIntervalMs = options.pollIntervalMs ?? 4000;
    this.timeoutMs = options.timeoutMs ?? 10 * 60 * 1000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  /** Create a client for an existing passport. */
  static connect(passportId: string, options?: MonarchOptions): Monarch {
    return new Monarch(passportId, options);
  }

  /** Verify any passport id — yours or someone else's. This is the KYA primitive. */
  async verify(passportId?: string): Promise<VerifyResult> {
    const id = passportId ?? this.passportId;
    const res = await this.fetchImpl(`${this.baseUrl}/api/v1/passports/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ passport_id: id }),
    });
    if (res.status === 404) return { valid: false, error: "unknown passport" };
    if (!res.ok) return { valid: false, error: `verify failed: ${res.status}` };
    return (await res.json()) as VerifyResult;
  }

  /**
   * Request approval for an action before executing it.
   * Inside guardrails the control plane auto-allows; otherwise the human
   * behind the passport gets pinged (telegram / web) and decides.
   */
  async requestApproval(req: ApprovalRequest): Promise<ApprovalResult> {
    const res = await this.fetchImpl(`${this.baseUrl}/api/v1/approvals/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ passport_id: this.passportId, ...req }),
    });
    if (!res.ok && res.status !== 403) return { status: "blocked", error: `request failed: ${res.status}` };
    return (await res.json()) as ApprovalResult;
  }

  /** Check the status of a pending approval. */
  async checkApproval(approvalId: string): Promise<ApprovalResult> {
    const res = await this.fetchImpl(
      `${this.baseUrl}/api/v1/approvals/${encodeURIComponent(approvalId)}`
    );
    if (!res.ok) return { status: "blocked", error: `check failed: ${res.status}` };
    return (await res.json()) as ApprovalResult;
  }

  /** Poll until a human decides. Throws on denial, block, or timeout. */
  async waitForDecision(approvalId: string): Promise<ApprovalResult> {
    const start = Date.now();
    for (;;) {
      const r = await this.checkApproval(approvalId);
      if (r.status === "approved" || r.status === "auto-allowed") return r;
      if (r.status === "denied") {
        throw new MonarchDeniedError(`denied by human${r.reason ? `: ${r.reason}` : ""}`, r);
      }
      if (r.status === "blocked") {
        throw new MonarchBlockedError(r.reason ?? "passport blocked", r);
      }
      if (Date.now() - start > this.timeoutMs) {
        throw new MonarchTimeoutError("timed out waiting for human decision", r);
      }
      await new Promise((resolve) => setTimeout(resolve, this.pollIntervalMs));
    }
  }

  /**
   * Guard an irreversible action: request approval, wait for the human if
   * needed, then run your function. The receipt hash comes back with the result.
   *
   * ```ts
   * const { result, receipt } = await monarch.guard(
   *   { action: "transfer $80 via Natural", amount: 80, reason: "invoice payout" },
   *   () => natural.transfer(80)
   * );
   * ```
   */
  async guard<T>(
    req: ApprovalRequest,
    fn: () => Promise<T> | T
  ): Promise<{ result: T; receipt?: string }> {
    const reqResult = await this.requestApproval(req);
    if (reqResult.status === "blocked") {
      throw new MonarchBlockedError(reqResult.reason ?? "passport blocked", reqResult);
    }
    let receipt = reqResult.receipt;
    if (reqResult.status === "auto-allowed" || reqResult.status === "approved") {
      // inside guardrails — proceed immediately
    } else if (reqResult.status === "pending" && reqResult.approval_id) {
      const decided = await this.waitForDecision(reqResult.approval_id);
      receipt = decided.receipt ?? receipt;
    } else if (reqResult.status === "denied") {
      throw new MonarchDeniedError("denied by human", reqResult);
    }
    const result = await fn();
    return { result, receipt };
  }
}

export class MonarchDeniedError extends Error {
  readonly result: ApprovalResult;
  constructor(message: string, result: ApprovalResult) {
    super(message);
    this.name = "MonarchDeniedError";
    this.result = result;
  }
}

export class MonarchBlockedError extends Error {
  readonly result: ApprovalResult;
  constructor(message: string, result: ApprovalResult) {
    super(message);
    this.name = "MonarchBlockedError";
    this.result = result;
  }
}

export class MonarchTimeoutError extends Error {
  readonly result: ApprovalResult;
  constructor(message: string, result: ApprovalResult) {
    super(message);
    this.name = "MonarchTimeoutError";
    this.result = result;
  }
}

export default Monarch;
