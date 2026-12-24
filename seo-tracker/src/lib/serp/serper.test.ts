import assert from "node:assert/strict";
import { createSerperProvider } from "./serper";
import { SerpProviderError } from "./types";

async function run() {
  const pagesRequested: number[] = [];

  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body ?? "{}")) as { page?: number };

    if (url.endsWith("/search")) {
      const page = body.page ?? 1;
      pagesRequested.push(page);
      if (page === 1) {
        // Real Google page 1 with a Local Pack frequently returns < 10 organic rows (e.g. 7);
        // Serper must still paginate into page 2 and page 3 until depth is reached or page is empty.
        return new Response(
          JSON.stringify({
            places: [
              {
                position: 1,
                title: "Inspire Fitness",
                website: "https://www.inspirefitness.ie",
                placeId: "ChIJ_INSPIRE",
                rating: 4.8,
                ratingCount: 112,
              },
            ],
            organic: Array.from({ length: 7 }, (_, idx) => ({
              position: idx + 1,
              title: `Result ${idx + 1}`,
              link: `https://site${idx + 1}.ie/page`,
            })),
          }),
          { status: 200 },
        );
      }
      if (page === 2) {
        return new Response(
          JSON.stringify({
            organic: [
              // Duplicate from page 1 should be skipped
              {
                position: 1,
                title: "Result 7",
                link: "https://site7.ie/page/",
              },
              ...Array.from({ length: 4 }, (_, idx) => ({
                position: idx + 2,
                title: `Page2 Result ${idx + 1}`,
                link: `https://page2-${idx + 1}.ie/`,
              })),
            ],
          }),
          { status: 200 },
        );
      }
      // Page 3 returns empty organic array -> should stop cleanly
      return new Response(
        JSON.stringify({
          organic: [],
        }),
        { status: 200 },
      );
    }

    if (url.endsWith("/maps")) {
      return new Response(
        JSON.stringify({
          places: [
            {
              position: 1,
              title: "Inspire Fitness",
              website: "https://inspirefitness.ie",
              rating: 4.8,
              ratingCount: 112,
            },
          ],
        }),
        { status: 200 },
      );
    }

    return new Response("not found", { status: 404 });
  };

  const provider = createSerperProvider({
    apiKey: "test-key",
    unitCostUsd: 0.001,
    fetchImpl: mockFetch,
  });

  const organic = await provider.fetchOrganic({
    term: "gym clonmel",
    location: "Clonmel",
    countryCode: "IE",
    languageCode: "en",
    device: "desktop",
    organicDepth: 30,
  });

  assert.deepEqual(
    pagesRequested,
    [1, 2, 3],
    "continues past <10 page 1 results and stops when page returns empty",
  );
  assert.equal(organic.organicEntries.length, 11);
  assert.equal(organic.organicEntries[7].rank, 8);
  assert.equal(organic.organicEntries[7].domain, "page2-1.ie");
  assert.equal(organic.localPackEntries.length, 1);
  assert.equal(organic.localPackEntries[0].domain, "inspirefitness.ie");
  assert.equal(organic.costUsd, 0.003);

  const maps = await provider.fetchMaps({
    term: "gym clonmel",
    location: "Clonmel",
    countryCode: "IE",
    languageCode: "en",
    device: "desktop",
    organicDepth: 30,
  });
  assert.equal(maps.mapsEntries.length, 1);
  assert.equal(maps.costUsd, 0.001);

  // Fallback to /places when /search omits embedded places[]
  let placesCalled = false;
  const fallbackProvider = createSerperProvider({
    apiKey: "test-key",
    unitCostUsd: 0.001,
    fetchImpl: async (input) => {
      const u = String(input);
      if (u.endsWith("/search")) {
        return new Response(
          JSON.stringify({
            organic: [{ position: 1, title: "Site", link: "https://site.ie" }],
          }),
          { status: 200 },
        );
      }
      if (u.endsWith("/places")) {
        placesCalled = true;
        return new Response(
          JSON.stringify({
            places: [
              { position: 1, title: "Bodega 1830", website: "https://bodega1830.com" },
              { position: 2, title: "Habibi", website: "https://habibiclonmel.ie" },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    },
  });
  const fbRes = await fallbackProvider.fetchOrganic({
    term: "restaurant clonmel",
    location: "Clonmel",
    countryCode: "IE",
    languageCode: "en",
    device: "desktop",
    organicDepth: 10,
  });
  assert.equal(placesCalled, true, "falls back to /places when /search omits places");
  assert.equal(fbRes.localPackEntries.length, 2);
  assert.equal(fbRes.localPackEntries[0].title, "Bodega 1830");
  assert.equal(fbRes.costUsd, 0.002);

  const badAuth = createSerperProvider({
    apiKey: "bad",
    fetchImpl: async () => new Response("unauthorized", { status: 401 }),
  });

  await assert.rejects(
    () =>
      badAuth.fetchMaps({
        term: "gym",
        location: "Dublin",
        countryCode: "IE",
        languageCode: "en",
        device: "desktop",
        organicDepth: 20,
      }),
    (err: unknown) =>
      err instanceof SerpProviderError &&
      err.code === "AUTH_FAILED" &&
      err.retryable === false,
  );

  console.log("serper.test.ts passed");
}

run();
