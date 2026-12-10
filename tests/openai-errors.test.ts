import { test } from "node:test";
import assert from "node:assert/strict";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const { onFailedAttempt, openAIRetryOptions } = await import("../packages/retrieval/openaiErrors.js");

const apiError = (status: number, type: string, code: string) =>
  Object.assign(new Error(`${status} ${type}`), { status, type, code, error: { type, code } });

test("no credits left fails at once with a clear message, whatever code OpenAI uses", () => {
  for (const code of ["credit_balance_exhausted", "insufficient_quota"]) {
    assert.throws(() => onFailedAttempt(apiError(429, "insufficient_quota", code)), (e: Error) => {
      assert.equal(e.name, "InsufficientQuotaError");
      assert.match(e.message, /no credits left/);
      return true;
    });
  }
});

test("an ordinary rate limit is retried", () => {
  assert.doesNotThrow(() => onFailedAttempt(apiError(429, "requests", "rate_limit_exceeded")));
});

test("client errors and aborts are not retried", () => {
  assert.throws(() => onFailedAttempt(apiError(401, "invalid_request_error", "invalid_api_key")));
  assert.throws(() => onFailedAttempt(Object.assign(new Error("aborted"), { name: "AbortError" })));
});

test("retries default to two and can be changed", () => {
  assert.equal(openAIRetryOptions().maxRetries, 2);
  process.env.OPENAI_MAX_RETRIES = "0";
  assert.equal(openAIRetryOptions().maxRetries, 0);
  delete process.env.OPENAI_MAX_RETRIES;
});
