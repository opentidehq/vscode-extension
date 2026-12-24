// The scripts' downloads of pinned files. Each is checked against its pin after it, so asking again is safe.
import { setTimeout as sleep } from "node:timers/promises";

/** `fetch`, asked again when the server is busy or broken (HTTP 429 or 5xx) or the connection fails: four tries in all. */
export async function fetchRetrying(
  url,
  options,
  { fetchImpl = fetch, waits = [2_000, 8_000, 20_000] } = {},
) {
  for (const wait of waits) {
    try {
      const response = await fetchImpl(url, options);
      if (response.status !== 429 && response.status < 500) return response;
    } catch {
      // Asked again below; the last try's error is the caller's.
    }
    await sleep(wait);
  }
  return fetchImpl(url, options);
}
