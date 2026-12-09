import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { get, set, del, ctor } = vi.hoisted(() => ({
  get: vi.fn(),
  set: vi.fn(),
  del: vi.fn(),
  ctor: vi.fn(),
}))

vi.mock('@upstash/redis', () => ({
  Redis: class {
    constructor(config: unknown) {
      ctor(config)
    }
    get = get
    set = set
    del = del
  },
}))

import {
  __resetCacheForTests,
  invalidateCache,
  REDIS_BREAKER_MS,
  REDIS_DEADLINE_MS,
  withCache,
} from '@/lib/cache'

describe('withCache', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    process.env.UPSTASH_REDIS_REST_URL = 'https://redis.test'
    process.env.UPSTASH_REDIS_REST_TOKEN = 'token'
    get.mockReset().mockResolvedValue(null)
    set.mockReset().mockResolvedValue('OK')
    del.mockReset().mockResolvedValue(1)
    ctor.mockReset()
    __resetCacheForTests()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('returns the cached value without calling fn', async () => {
    get.mockResolvedValue('cached')
    const fn = vi.fn()
    await expect(withCache('a:b:c', 60, fn)).resolves.toBe('cached')
    expect(fn).not.toHaveBeenCalled()
    expect(set).not.toHaveBeenCalled()
  })

  it('calls fn and stores the result on a miss', async () => {
    await expect(withCache('a:b:c', 60, async () => 'fresh')).resolves.toBe('fresh')
    expect(set).toHaveBeenCalledWith('a:b:c', 'fresh', { ex: 60 })
  })

  it('fails open when get rejects and opens the breaker', async () => {
    get.mockRejectedValue(new Error('fetch failed'))
    await expect(withCache('a:b:c', 60, async () => 'fresh')).resolves.toBe('fresh')
    // Breaker is open: neither the set nor the next call touches Redis.
    expect(set).not.toHaveBeenCalled()
    await withCache('a:b:c', 60, async () => 'fresh')
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('uses Redis again once the breaker window has passed', async () => {
    get.mockRejectedValueOnce(new Error('fetch failed'))
    await withCache('a:b:c', 60, async () => 'fresh')
    vi.advanceTimersByTime(REDIS_BREAKER_MS + 1)
    await withCache('a:b:c', 60, async () => 'fresh')
    expect(get).toHaveBeenCalledTimes(2)
    expect(set).toHaveBeenCalledTimes(1)
  })

  it('returns the value when set rejects', async () => {
    set.mockRejectedValue(new Error('fetch failed'))
    await expect(withCache('a:b:c', 60, async () => 'fresh')).resolves.toBe('fresh')
  })

  it('propagates errors from fn and does not cache them', async () => {
    await expect(
      withCache('a:b:c', 60, async () => {
        throw new Error('source down')
      })
    ).rejects.toThrow('source down')
    expect(set).not.toHaveBeenCalled()
  })

  it('skips Redis entirely when env vars are missing', async () => {
    delete process.env.UPSTASH_REDIS_REST_URL
    await expect(withCache('a:b:c', 60, async () => 'fresh')).resolves.toBe('fresh')
    await invalidateCache('a:b:c')
    expect(ctor).not.toHaveBeenCalled()
  })

  it('configures one retry and a per-command deadline as a signal factory', async () => {
    await withCache('a:b:c', 60, async () => 'fresh')
    const config = ctor.mock.calls[0][0]
    expect(config.retry.retries).toBe(1)
    expect(typeof config.signal).toBe('function')
    const signal: AbortSignal = config.signal()
    expect(signal.aborted).toBe(false)
    expect(REDIS_DEADLINE_MS).toBeLessThanOrEqual(1000)
  })

  it('does not log user input from the cache key', async () => {
    await withCache('spotify:search:secret query', 60, async () => 'fresh')
    const logged = (console.info as unknown as ReturnType<typeof vi.fn>).mock.calls.flat().join(' ')
    expect(logged).toContain('spotify:search')
    expect(logged).not.toContain('secret query')
  })

  it('invalidateCache swallows Redis errors', async () => {
    del.mockRejectedValue(new Error('fetch failed'))
    await expect(invalidateCache('a:b:c')).resolves.toBeUndefined()
  })
})
