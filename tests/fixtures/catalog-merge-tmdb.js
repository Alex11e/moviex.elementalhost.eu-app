"use strict";

const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, options) => {
  const url = new URL(input);
  if (url.hostname !== "api.themoviedb.org") return originalFetch(input, options);
  if (url.pathname === "/3/search/multi") {
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (url.searchParams.get("query") === "Hibateszt") {
      return Response.json({ error: "unavailable" }, { status: 503 });
    }
    return Response.json({ results: [], page: 1, total_pages: 1, total_results: 0 });
  }
  throw new Error(`Unexpected TMDB request: ${url.pathname}`);
};
