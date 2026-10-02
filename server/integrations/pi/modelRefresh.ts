import { getModelRuntime } from "./auth.ts";
import { refreshActiveModelMetadata } from "./runtime/runtimeManager.ts";

export interface ModelRefreshResult {
  ok: boolean;
  aborted: boolean;
  errors: Array<{ provider: string; message: string }>;
}

let inFlight: Promise<ModelRefreshResult> | undefined;

/** Refresh Pi's catalog and models.json without replacing session runtimes. */
export function refreshModelCatalog(force = true): Promise<ModelRefreshResult> {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const runtime = await getModelRuntime();
    const result = await runtime.refresh({ allowNetwork: true, force, signal: AbortSignal.timeout(30_000) });
    refreshActiveModelMetadata();
    const errors = [...result.errors].map(([provider, error]) => ({ provider, message: error.message }));
    return { ok: !result.aborted && errors.length === 0, aborted: result.aborted, errors };
  })().finally(() => { inFlight = undefined; });
  return inFlight;
}

/** Best-effort startup refresh, then every six hours; offline caches still work. */
export function startModelRefreshTimer() {
  const refresh = () => {
    void refreshModelCatalog(false).then((result) => {
      if (!result.ok) console.warn("[models] Catalog refresh incomplete:", result);
    }).catch((error) => console.warn("[models] Catalog refresh failed:", error));
  };
  refresh();
  return setInterval(refresh, 6 * 60 * 60 * 1000).unref();
}
