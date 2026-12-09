import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import {
  getTrackSummary,
  MAX_TRACK_IDS,
  SPOTIFY_TRACK_ID_PATTERN,
  TRACKS_ROUTE_DEADLINE_MS,
} from "@/lib/spotify/track"
import { serverTiming, timed, type TimingEntry } from "@/lib/timing"

/** Lookups running at the same time. */
const CONCURRENCY = 5

type TrackMap = Record<string, { name: string; artist: string }>

/**
 * GET /api/spotify/tracks?ids=a,b,c
 * Optional display metadata (name, artist) for a set of tracks.
 * Always answers 200 with the subset that could be resolved in time.
 */
export async function GET(request: NextRequest) {
  const timings: TimingEntry[] = []

  const supabase = await createClient()
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user) {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "Authentication required", status: 401 } },
      { status: 401 }
    )
  }

  const raw = new URL(request.url).searchParams.get("ids") ?? ""
  const ids = Array.from(
    new Set(
      raw
        .split(",")
        .map((id) => id.trim())
        .filter((id) => SPOTIFY_TRACK_ID_PATTERN.test(id))
    )
  ).slice(0, MAX_TRACK_IDS)

  if (ids.length === 0) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "Query parameter 'ids' must contain at least one valid track id",
          status: 400,
        },
      },
      { status: 400 }
    )
  }

  const tracks: TrackMap = {}
  let deadlineReached = false

  // Small worker pool; each worker stops picking up new ids once the deadline passed.
  let next = 0
  const worker = async () => {
    while (next < ids.length && !deadlineReached) {
      const id = ids[next++]
      const summary = await getTrackSummary(id)
      // Results arriving after the deadline are dropped from this response,
      // but the lookup has already filled the cache for the next request.
      if (summary && !deadlineReached) {
        tracks[id] = { name: summary.name, artist: summary.artist }
      }
    }
  }

  // The per-track timeout does not cover token acquisition or queued lookups,
  // so the route enforces its own end-to-end deadline.
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<void>((resolve) => {
    deadlineTimer = setTimeout(() => {
      deadlineReached = true
      resolve()
    }, TRACKS_ROUTE_DEADLINE_MS)
  })

  try {
    await timed(
      "tracks.lookup",
      () =>
        Promise.race([
          Promise.all(Array.from({ length: Math.min(CONCURRENCY, ids.length) }, worker)),
          deadline,
        ]),
      () => ({ requested: ids.length, resolved: Object.keys(tracks).length, deadlineReached }),
      timings
    )
  } catch (error) {
    // getTrackSummary never throws; this is a safety net so the response stays 200.
    console.error("Error resolving track summaries:", error)
  } finally {
    clearTimeout(deadlineTimer)
  }

  return NextResponse.json(
    { tracks: { ...tracks } },
    {
      headers: {
        "Server-Timing": serverTiming(timings),
        "Cache-Control": "private, max-age=300",
      },
    }
  )
}
