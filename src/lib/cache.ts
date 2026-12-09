// src/lib/cache.ts
import { Redis } from '@upstash/redis'
import { errorLabel, timed } from '@/lib/timing'

/** Hard deadline for one Redis command, including its retry. */
export const REDIS_DEADLINE_MS = 500
/** After a Redis failure, skip Redis for this long instead of paying the deadline again. */
export const REDIS_BREAKER_MS = 30_000

let redis: Redis | null = null
let warnedMissingEnv = false
let breakerOpenUntil = 0

function getRedis(): Redis | null {
  if (redis) return redis

  const url = process.env.UPSTASH_REDIS_REST_URL
  const token = process.env.UPSTASH_REDIS_REST_TOKEN
  if (!url || !token) {
    if (!warnedMissingEnv) {
      warnedMissingEnv = true
      console.warn('[cache] UPSTASH_REDIS_REST_URL/TOKEN not set — caching disabled')
    }
    return null
  }

  redis = new Redis({
    url,
    token,
    // SDK default is 5 retries with exponential backoff (~4.3 s per failing command).
    retry: { retries: 1, backoff: () => 50 },
    // Must be a function: with a plain AbortSignal the SDK turns an abort into a
    // successful response whose result is the string "Aborted", which would be
    // served as a cache hit. The function form makes the command throw instead.
    signal: () => AbortSignal.timeout(REDIS_DEADLINE_MS),
  })
  return redis
}

/** `spotify:search:some query` -> `spotify:search` — keeps user input out of logs. */
function keyPrefix(key: string): string {
  return key.split(':').slice(0, 2).join(':')
}

/**
 * Runs one Redis command, bounded and fail-open.
 * Returns `undefined` when Redis is disabled, the breaker is open, or the command failed.
 */
async function redisOp<T>(
  op: string,
  key: string,
  run: (client: Redis) => Promise<T>,
  meta?: (result: T) => Record<string, boolean>
): Promise<T | undefined> {
  const client = getRedis()
  if (!client) return undefined
  if (Date.now() < breakerOpenUntil) return undefined

  try {
    return await timed(op, () => run(client), (result) => ({
      key: keyPrefix(key),
      ...meta?.(result),
    }))
  } catch (error) {
    breakerOpenUntil = Date.now() + REDIS_BREAKER_MS
    console.warn(
      `[cache] ${op} failed for ${keyPrefix(key)} — skipping Redis for ${REDIS_BREAKER_MS / 1000}s:`,
      errorLabel(error)
    )
    return undefined
  }
}

/**
 * Cache-aside wrapper. Returns cached value if present, otherwise calls `fn`,
 * stores the result, and returns it.
 *
 * Falls open on Redis errors — if Redis is unavailable the function is called
 * directly so the app never breaks because of a cache outage. Each Redis command
 * is bounded by REDIS_DEADLINE_MS.
 */
export async function withCache<T>(
  key: string,
  ttlSeconds: number,
  fn: () => Promise<T>
): Promise<T> {
  const cached = await redisOp(
    'redis.get',
    key,
    (client) => client.get<T>(key),
    (result) => ({ hit: result !== null })
  )
  if (cached !== undefined && cached !== null) return cached

  const value = await fn()

  await redisOp('redis.set', key, (client) => client.set(key, value, { ex: ttlSeconds }))

  return value
}

/** Explicitly delete a cache key (e.g. on lobby create/delete). */
export async function invalidateCache(key: string): Promise<void> {
  await redisOp('redis.del', key, (client) => client.del(key))
}

/** Test-only: reset module state. */
export function __resetCacheForTests(): void {
  redis = null
  warnedMissingEnv = false
  breakerOpenUntil = 0
}
