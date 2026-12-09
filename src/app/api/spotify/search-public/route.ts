import { NextResponse } from "next/server";
import { getClientCredentialsToken } from "@/lib/spotify/client-credentials";
import { spotifyFetch } from "@/lib/spotify/fetch";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const query = searchParams.get("q");

  if (!query) {
    return NextResponse.json({ error: "Query is required" }, { status: 400 });
  }

  try {
    // 1. Get Client Credentials Token (cached, bounded)
    const accessToken = await getClientCredentialsToken();
    if (!accessToken) {
      throw new Error("Spotify credentials not configured");
    }

    // 2. Search Spotify
    const searchResponse = await spotifyFetch(
      "spotify.search",
      `https://api.spotify.com/v1/search?q=${encodeURIComponent(query)}&type=track&limit=5`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );

    const searchData = await searchResponse.json();

    if (!searchResponse.ok) {
      throw new Error(searchData.error?.message || "Spotify search failed");
    }

    return NextResponse.json(searchData.tracks.items);
  } catch (error: any) {
    console.error("Public search error:", error);
    return NextResponse.json(
      { error: error.message || "Internal Server Error" },
      { status: 500 }
    );
  }
}
