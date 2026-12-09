import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  TRACK_SUMMARY_RETRY_MS,
  useTrackSummaries,
} from '@/app/lobby/[id]/useTrackSummaries'

const A = 'a'.repeat(22)
const B = 'b'.repeat(22)
const C = 'c'.repeat(22)

const meta = (name: string) => ({ name, artist: 'artist' })
const ok = (tracks: Record<string, unknown>) => Promise.resolve(Response.json({ tracks }))
const requestedIds = (call: unknown[]) =>
  new URL(String(call[0]), 'http://localhost').searchParams.get('ids')!.split(',')

/** Lets pending promise callbacks and state updates settle without moving the clock. */
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0) })
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

describe('useTrackSummaries', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.useFakeTimers()
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('does not refetch when polls pass a new array with the same ids', async () => {
    fetchMock.mockImplementation(() => ok({ [A]: meta('Song A'), [B]: meta('Song B') }))

    const { result, rerender } = renderHook(({ ids }) => useTrackSummaries(ids), {
      initialProps: { ids: [A, B, null] as Array<string | null> },
    })
    await flush()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(requestedIds(fetchMock.mock.calls[0])).toEqual([A, B])
    expect(result.current).toEqual({ [A]: meta('Song A'), [B]: meta('Song B') })

    for (let poll = 0; poll < 5; poll++) {
      rerender({ ids: [B, A, null] })
      await advance(3000)
    }

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('retries a failed request after the delay, not on the polls in between', async () => {
    fetchMock.mockImplementationOnce(() => Promise.reject(new Error('network down')))
    fetchMock.mockImplementation(() => ok({ [A]: meta('Song A') }))

    const { result, rerender } = renderHook(({ ids }) => useTrackSummaries(ids), {
      initialProps: { ids: [A] },
    })
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(result.current).toEqual({})

    // Polls every 3 s keep the ids unchanged: no request until the retry timer fires.
    const polls = TRACK_SUMMARY_RETRY_MS / 3000 - 1
    for (let poll = 0; poll < polls; poll++) {
      rerender({ ids: [A] })
      await advance(3000)
    }
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await advance(3000)

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(result.current).toEqual({ [A]: meta('Song A') })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('retries when the server answers with an error status', async () => {
    fetchMock.mockImplementationOnce(() => Promise.resolve(new Response('', { status: 503 })))
    fetchMock.mockImplementation(() => ok({ [A]: meta('Song A') }))

    const { result } = renderHook(() => useTrackSummaries([A]))
    await flush()
    expect(result.current).toEqual({})

    await advance(TRACK_SUMMARY_RETRY_MS)

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(result.current).toEqual({ [A]: meta('Song A') })
  })

  it('keeps a partial result and retries only the missing ids after the delay', async () => {
    fetchMock.mockImplementationOnce(() => ok({ [A]: meta('Song A') }))
    fetchMock.mockImplementation(() => ok({ [B]: meta('Song B') }))

    const { result } = renderHook(() => useTrackSummaries([A, B]))
    await flush()

    expect(result.current).toEqual({ [A]: meta('Song A') })
    // The partial success must not trigger an immediate second request.
    await advance(TRACK_SUMMARY_RETRY_MS - 1)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await advance(1)

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(requestedIds(fetchMock.mock.calls[1])).toEqual([B])
    expect(result.current).toEqual({ [A]: meta('Song A'), [B]: meta('Song B') })
  })

  it('backs off: the second retry waits twice as long', async () => {
    fetchMock.mockImplementation(() => Promise.reject(new Error('network down')))

    renderHook(() => useTrackSummaries([A]))
    await flush()
    await advance(TRACK_SUMMARY_RETRY_MS)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    await advance(TRACK_SUMMARY_RETRY_MS)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    await advance(TRACK_SUMMARY_RETRY_MS)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('clears the retry timer on unmount', async () => {
    fetchMock.mockImplementation(() => Promise.reject(new Error('network down')))

    const { unmount } = renderHook(() => useTrackSummaries([A]))
    await flush()
    expect(vi.getTimerCount()).toBe(1)

    unmount()

    expect(vi.getTimerCount()).toBe(0)
    await advance(TRACK_SUMMARY_RETRY_MS * 2)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('cancels a pending retry and fetches at once when the ids change', async () => {
    fetchMock.mockImplementationOnce(() => Promise.reject(new Error('network down')))
    fetchMock.mockImplementation(() => ok({ [A]: meta('Song A'), [C]: meta('Song C') }))

    const { result, rerender } = renderHook(({ ids }) => useTrackSummaries(ids), {
      initialProps: { ids: [A] },
    })
    await flush()
    expect(vi.getTimerCount()).toBe(1)

    rerender({ ids: [A, C] })
    await flush()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(requestedIds(fetchMock.mock.calls[1])).toEqual([A, C])
    expect(result.current).toEqual({ [A]: meta('Song A'), [C]: meta('Song C') })
    expect(vi.getTimerCount()).toBe(0)

    await advance(TRACK_SUMMARY_RETRY_MS * 2)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('makes no request when there are no ids', async () => {
    renderHook(() => useTrackSummaries([null, undefined]))
    await flush()

    expect(fetchMock).not.toHaveBeenCalled()
  })
})
