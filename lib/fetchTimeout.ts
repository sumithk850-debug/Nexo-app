// KYVORIX AI — bound a provider call: the caller's cancel signal plus a hard time ceiling.
export function withTimeout(signal: AbortSignal | null | undefined, ms: number): AbortSignal {
  const controller = new AbortController();
  const abort = (reason: unknown) => { if (!controller.signal.aborted) controller.abort(reason); };
  const timer = setTimeout(() => abort(new DOMException("The provider did not answer in time.", "TimeoutError")), ms);
  (timer as { unref?: () => void }).unref?.();
  const done = () => clearTimeout(timer);
  controller.signal.addEventListener("abort", done, { once: true });
  if (signal) {
    if (signal.aborted) abort(signal.reason);
    else signal.addEventListener("abort", () => abort(signal.reason), { once: true });
  }
  return controller.signal;
}
