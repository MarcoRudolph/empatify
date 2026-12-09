// src/lib/timing.ts
// Per-call latency tracing. One structured line per operation, greppable by "[latency]".

type Meta = Record<string, string | number | boolean | undefined>

export interface TimingEntry {
  op: string
  ms: number
}

/**
 * Runs `fn`, logs how long it took, and rethrows on failure.
 *
 * `meta` may be a function of the result so callers can log e.g. an HTTP status
 * or cache hit/miss. Never pass tokens or user input as meta.
 */
export async function timed<T>(
  op: string,
  fn: () => Promise<T>,
  meta?: Meta | ((result: T) => Meta),
  sink?: TimingEntry[]
): Promise<T> {
  const start = performance.now()
  const elapsed = () => Math.round(performance.now() - start)
  try {
    const result = await fn()
    const ms = elapsed()
    sink?.push({ op, ms })
    const extra = typeof meta === 'function' ? meta(result) : meta
    console.info('[latency]', JSON.stringify({ op, ms, ok: true, ...extra }))
    return result
  } catch (error) {
    const ms = elapsed()
    sink?.push({ op, ms })
    const extra = typeof meta === 'function' ? undefined : meta
    console.info(
      '[latency]',
      JSON.stringify({ op, ms, ok: false, error: errorLabel(error), ...extra })
    )
    throw error
  }
}

export function errorLabel(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`.slice(0, 200)
  return String(error).slice(0, 200)
}

/** Formats collected entries as a Server-Timing header value. */
export function serverTiming(entries: TimingEntry[]): string {
  return entries
    .map(({ op, ms }, i) => `${i}_${op.replace(/[^a-zA-Z0-9_-]/g, '_')};dur=${ms}`)
    .join(', ')
}
