"use client"

import { useEffect, useRef, useState } from "react"

export type TrackSummaryMap = Record<string, { name: string; artist: string }>

/** First retry delay after a failed or incomplete lookup; doubles up to the max. */
export const TRACK_SUMMARY_RETRY_MS = 30_000
export const TRACK_SUMMARY_RETRY_MAX_MS = 300_000
/** Matches MAX_TRACK_IDS of GET /api/spotify/tracks. */
const MAX_IDS_PER_REQUEST = 50

/**
 * Resolves Spotify track ids to display metadata via GET /api/spotify/tracks.
 *
 * Optional data: ids that cannot be resolved are simply absent from the result.
 * The lookup is keyed on the *set of wanted ids* (as a string), so a caller that
 * passes a fresh array on every poll does not trigger new requests. Ids that
 * stay unresolved are retried by an explicit timer, independent of re-renders.
 */
export function useTrackSummaries(ids: ReadonlyArray<string | null | undefined>): TrackSummaryMap {
  const wantedKey = Array.from(new Set(ids.filter((id): id is string => Boolean(id))))
    .sort()
    .join(",")

  const [summaries, setSummaries] = useState<TrackSummaryMap>({})
  const [retryTick, setRetryTick] = useState(0)
  // Read inside the effect without making the resolved map a dependency:
  // a partial success must not refetch the still-missing ids straight away.
  const resolvedRef = useRef<TrackSummaryMap>({})
  const failedAttemptsRef = useRef(0)

  useEffect(() => {
    if (!wantedKey) return
    const missing = wantedKey.split(",").filter((id) => !resolvedRef.current[id])
    if (missing.length === 0) return

    const batch = missing.slice(0, MAX_IDS_PER_REQUEST)
    const controller = new AbortController()
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let cancelled = false

    const run = async () => {
      let received: TrackSummaryMap = {}
      try {
        const response = await fetch(`/api/spotify/tracks?ids=${batch.join(",")}`, {
          signal: controller.signal,
        })
        if (response.ok) {
          const data = await response.json()
          received = data?.tracks ?? {}
        }
      } catch {
        // Network error or abort; handled below.
      }
      if (cancelled) return

      if (Object.keys(received).length > 0) {
        resolvedRef.current = { ...resolvedRef.current, ...received }
        setSummaries(resolvedRef.current)
      }

      if (batch.some((id) => !resolvedRef.current[id])) {
        failedAttemptsRef.current += 1
        const delay = Math.min(
          TRACK_SUMMARY_RETRY_MS * 2 ** (failedAttemptsRef.current - 1),
          TRACK_SUMMARY_RETRY_MAX_MS
        )
        retryTimer = setTimeout(() => setRetryTick((tick) => tick + 1), delay)
        return
      }

      failedAttemptsRef.current = 0
      // More ids than fit into one request: continue with the next batch.
      if (missing.length > batch.length) setRetryTick((tick) => tick + 1)
    }

    void run()

    return () => {
      cancelled = true
      controller.abort()
      clearTimeout(retryTimer)
    }
  }, [wantedKey, retryTick])

  return summaries
}
