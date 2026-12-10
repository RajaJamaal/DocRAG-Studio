// LangChain stops retrying when error.code is "insufficient_quota", but OpenAI now sends
// type "insufficient_quota" with code "credit_balance_exhausted". The call was then retried
// about six times with growing waits, so every request looked hung instead of failing.

const NO_RETRY_STATUS = [400, 401, 402, 403, 404, 405, 406, 407, 409];

export class InsufficientQuotaError extends Error {
  name = "InsufficientQuotaError";
}

// Throwing stops the retries; returning lets the next attempt run.
export function onFailedAttempt(error: any): void {
  if (error?.name === "AbortError" || error?.message?.startsWith("Cancel") || error?.code === "ECONNABORTED") throw error;
  const type = error?.type ?? error?.error?.type;
  const code = error?.code ?? error?.error?.code;
  if (type === "insufficient_quota" || code === "insufficient_quota" || code === "credit_balance_exhausted") {
    throw new InsufficientQuotaError(
      "The OpenAI account has no credits left. Add credits at https://platform.openai.com/settings/organization/billing/"
    );
  }
  const status = Number(error?.response?.status ?? error?.status);
  if (NO_RETRY_STATUS.includes(status)) throw error;
}

export function openAIRetryOptions() {
  return { maxRetries: Number(process.env.OPENAI_MAX_RETRIES ?? 2), onFailedAttempt };
}
