import assert from "node:assert/strict";
import { createDataForSeoProvider } from "./dataforseo";
import { formatDataForSeoLocation } from "./locations";
import { SerpProviderError } from "./types";

// Location formatting
assert.equal(formatDataForSeoLocation("Dublin", "IE"), "Dublin,Ireland");
assert.equal(
  formatDataForSeoLocation("Clonmel, County Tipperary, Ireland", "IE"),
  "Clonmel,County Tipperary,Ireland",
);
assert.equal(formatDataForSeoLocation("Cork, IE", "IE"), "Cork,Ireland");

// Organic + Local Pack fixture parsing
let lastRequest: { url: string; headers: Record<string, string>; body: unknown } | null = null;
const mockFetch: typeof fetch = async (input, init) => {
  const url = String(input);
  lastRequest = {
    url,
    headers: (init?.headers ?? {}) as Record<string, string>,
    body: init?.body ? JSON.parse(String(init.body)) : null,
  };

  if (url.includes("/organic/live/advanced")) {
    return new Response(
      JSON.stringify({
        status_code: 20000,
        cost: 0.002,
        tasks: [
          {
            status_code: 20000,
            status_message: "Ok.",
            cost: 0.002,
            result: [
              {
                se_results_count: 14500,
                items: [
                  {
                    type: "local_pack",
                    rank_group: 1,
                    title: "Optimal Health at Inspire",
                    domain: "optimalhealthatinspire.ie",
                    url: "https://optimalhealthatinspire.ie",
                    place_id: "ChIJ_OPT",
                    rating: { value: 4.9, votes_count: 72 },
                    is_paid: false,
                  },
                  {
                    type: "local_pack",
                    rank_group: 2,
                    title: "Sponsored Clinic",
                    is_paid: true,
                  },
                  {
                    type: "organic",
                    rank_group: 1,
                    title: "Infrared Therapy Clonmel",
                    url: "https://www.optimalhealthatinspire.ie/infrared",
                    domain: "www.optimalhealthatinspire.ie",
                    description: "Book infrared light therapy in Clonmel.",
                  },
                  {
                    type: "organic",
                    rank_group: 2,
                    title: "Rival Health",
                    url: "https://rival.ie/",
                    domain: "rival.ie",
                  },
                ],
              },
            ],
          },
        ],
      }),
      { status: 200 },
    );
  }

  if (url.includes("/maps/live/advanced")) {
    return new Response(
      JSON.stringify({
        status_code: 20000,
        tasks: [
          {
            status_code: 20000,
            cost: 0.0015,
            result: [
              {
                items: [
                  {
                    type: "maps_search",
                    title: "Ad Result",
                    is_paid: true,
                  },
                  {
                    type: "maps_search",
                    title: "Optimal Health at Inspire",
                    domain: "optimalhealthatinspire.ie",
                    place_id: "ChIJ_OPT",
                    rating: { value: 4.9, votes_count: 72 },
                    address: "Clonmel, Co. Tipperary",
                  },
                ],
              },
            ],
          },
        ],
      }),
      { status: 200 },
    );
  }

  return new Response("not found", { status: 404 });
};

async function run() {
  const provider = createDataForSeoProvider({
    login: "user@example.com",
    password: "secret",
    fetchImpl: mockFetch,
  });

  assert.equal(provider.isConfigured(), true);

  const organic = await provider.fetchOrganic({
    term: "infrared therapy clonmel",
    location: "Clonmel, County Tipperary",
    countryCode: "IE",
    languageCode: "en",
    device: "desktop",
    organicDepth: 100,
  });

  assert.ok(lastRequest?.headers.Authorization.startsWith("Basic "));
  assert.equal(organic.costUsd, 0.002);
  assert.equal(organic.organicEntries.length, 2);
  assert.equal(organic.organicEntries[0].domain, "optimalhealthatinspire.ie");
  assert.equal(organic.localPackEntries.length, 1);
  assert.equal(organic.localPackEntries[0].placeId, "ChIJ_OPT");
  assert.equal(organic.localPackEntries[0].rating, 4.9);

  const maps = await provider.fetchMaps({
    term: "infrared therapy clonmel",
    location: "Clonmel",
    countryCode: "IE",
    languageCode: "en",
    device: "desktop",
    organicDepth: 100,
  });
  assert.equal(maps.costUsd, 0.0015);
  assert.equal(maps.mapsEntries.length, 1);
  assert.equal(maps.mapsEntries[0].rank, 1);

  // Error handling: invalid location
  const badLocProvider = createDataForSeoProvider({
    login: "u",
    password: "p",
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          status_code: 20000,
          tasks: [{ status_code: 40501, status_message: "Invalid Field: 'location_name'" }],
        }),
        { status: 200 },
      ),
  });

  await assert.rejects(
    () =>
      badLocProvider.fetchOrganic({
        term: "gym",
        location: "FakeTown",
        countryCode: "IE",
        languageCode: "en",
        device: "desktop",
        organicDepth: 100,
      }),
    (err: unknown) =>
      err instanceof SerpProviderError &&
      err.code === "INVALID_LOCATION" &&
      err.retryable === false,
  );

  // Rate limit error is retryable
  const rateLimitProvider = createDataForSeoProvider({
    login: "u",
    password: "p",
    fetchImpl: async () => new Response("slow down", { status: 429 }),
  });

  await assert.rejects(
    () =>
      rateLimitProvider.fetchMaps({
        term: "gym",
        location: "Dublin",
        countryCode: "IE",
        languageCode: "en",
        device: "desktop",
        organicDepth: 100,
      }),
    (err: unknown) =>
      err instanceof SerpProviderError &&
      err.code === "RATE_LIMITED" &&
      err.retryable === true,
  );

  console.log("dataforseo.test.ts passed");
}

run();
