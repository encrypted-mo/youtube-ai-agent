import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildPollinationsUrl,
  canvasFor,
  findStockVisual,
  generatePollinationsImage,
  searchPixabayPhoto,
  searchPixabayVideo,
} from "./visualFetcher";

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

function stubFetch(...responses: Response[]) {
  const fetchMock = vi.fn<FetchFn>(async () => {
    const next = responses.shift();
    if (!next) throw new Error("unexpected fetch");
    return next;
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const pixabayVideo = (
  id: number,
  duration: number,
  fileUrl: string,
  width = 1080,
  height = 1920,
) => ({
  id,
  pageURL: `https://pixabay.com/videos/video-${id}/`,
  type: "film",
  tags: "rainy street",
  duration,
  user: `Creator ${id}`,
  videos: {
    large: {
      url: fileUrl,
      width,
      height,
      size: 1000000,
      thumbnail: `https://cdn.pixabay.com/video/${id}_large.jpg`,
    },
  },
});

describe("canvasFor", () => {
  it("maps formats to 1080p canvases", () => {
    expect(canvasFor("SHORT")).toEqual({
      width: 1080,
      height: 1920,
      orientation: "portrait",
    });
    expect(canvasFor("LONG_FORM")).toEqual({
      width: 1920,
      height: 1080,
      orientation: "landscape",
    });
  });
});

describe("Pollinations", () => {
  it("builds a URL with size, seed and an encoded prompt", () => {
    const url = new URL(
      buildPollinationsUrl("a fox / at dawn?", {
        width: 1080,
        height: 1920,
        seed: 42,
      }),
    );
    expect(url.origin).toBe("https://image.pollinations.ai");
    expect(url.pathname).toBe("/prompt/a%20fox%20%2F%20at%20dawn%3F");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      width: "1080",
      height: "1920",
      seed: "42",
      nologo: "true",
    });
  });

  it("downloads the image and sends the optional token", async () => {
    vi.stubEnv("POLLINATIONS_TOKEN", "tok");
    const fetchMock = stubFetch(
      new Response(new Uint8Array(4096), {
        headers: { "content-type": "image/jpeg" },
      }),
    );
    const image = await generatePollinationsImage("a fox", {
      width: 1080,
      height: 1920,
      seed: 7,
    });
    expect(image.bytes.length).toBe(4096);
    expect(image.seed).toBe(7);
    expect(fetchMock.mock.calls[0][1]?.headers).toEqual({
      Authorization: "Bearer tok",
    });
  });

  it("explains rate limits and rejects non-image responses", async () => {
    stubFetch(
      new Response("slow down", {
        status: 429,
        headers: { "content-type": "text/plain" },
      }),
    );
    await expect(
      generatePollinationsImage("a fox", { width: 64, height: 64 }),
    ).rejects.toThrow(/rate limited/);

    stubFetch(
      new Response("<html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
    );
    await expect(
      generatePollinationsImage("a fox", { width: 64, height: 64 }),
    ).rejects.toThrow(/Pollinations returned 200/);
  });
});

describe("Pixabay video search", () => {
  it("uses the video endpoint and Pixabay key, choosing a suitable clip", async () => {
    vi.stubEnv("PIXABAY_API_KEY", "pb-key");
    const fetchMock = stubFetch(
      json({
        total: 3,
        hits: [
          pixabayVideo(10, 20, "https://cdn.pixabay.com/video/10.mp4"),
          pixabayVideo(11, 3, "https://cdn.pixabay.com/video/11.mp4"),
          pixabayVideo(12, 15, "https://cdn.pixabay.com/video/12.mp4"),
        ],
      }),
    );

    const result = await searchPixabayVideo("rainy street", {
      orientation: "portrait",
      minDurationSeconds: 8,
      excludeUrls: ["https://cdn.pixabay.com/video/10.mp4"],
    });

    expect(result).toMatchObject({
      kind: "video",
      pexelsId: 12,
      url: "https://cdn.pixabay.com/video/12.mp4",
      credit: "Creator 12",
      durationSeconds: 15,
    });

    const [requestedUrl, init] = fetchMock.mock.calls[0];
    const parsed = new URL(requestedUrl);
    expect(parsed.origin).toBe("https://pixabay.com");
    expect(parsed.pathname).toBe("/api/videos/");
    expect(parsed.searchParams.get("key")).toBe("pb-key");
    expect(parsed.searchParams.get("q")).toBe("rainy street");
    expect(init).toMatchObject({ next: { revalidate: 86400 } });
  });

  it("rejects a video rendition with the wrong orientation", async () => {
    vi.stubEnv("PIXABAY_API_KEY", "pb-key");
    stubFetch(
      json({
        total: 1,
        hits: [
          pixabayVideo(
            20,
            12,
            "https://cdn.pixabay.com/video/20.mp4",
            1920,
            1080,
          ),
        ],
      }),
    );
    await expect(
      searchPixabayVideo("city", { orientation: "portrait" }),
    ).resolves.toBeNull();
  });
});

describe("Pixabay photo search and fallback", () => {
  it("uses the photo endpoint and returns the large image", async () => {
    vi.stubEnv("PIXABAY_API_KEY", "pb-key");
    const fetchMock = stubFetch(
      json({
        total: 1,
        hits: [
          {
            id: 5,
            pageURL: "https://pixabay.com/photos/rainy-street-5/",
            type: "photo",
            tags: "rainy street",
            previewURL: "https://cdn.pixabay.com/preview/5.jpg",
            webformatURL: "https://cdn.pixabay.com/web/5.jpg",
            largeImageURL: "https://cdn.pixabay.com/large/5.jpg",
            imageWidth: 4000,
            imageHeight: 6000,
            user: "Ana",
          },
        ],
      }),
    );

    const result = await searchPixabayPhoto("rainy street", {
      orientation: "portrait",
    });

    expect(result).toMatchObject({
      kind: "photo",
      pexelsId: 5,
      url: "https://cdn.pixabay.com/large/5.jpg",
      previewUrl: "https://cdn.pixabay.com/web/5.jpg",
      credit: "Ana",
      width: 4000,
      height: 6000,
    });

    const parsed = new URL(fetchMock.mock.calls[0][0]);
    expect(parsed.pathname).toBe("/api/");
    expect(parsed.searchParams.get("key")).toBe("pb-key");
    expect(parsed.searchParams.get("orientation")).toBe("vertical");
    expect(parsed.searchParams.get("image_type")).toBe("photo");
  });

  it("falls back to a photo when no suitable video exists", async () => {
    vi.stubEnv("PIXABAY_API_KEY", "pb-key");
    stubFetch(
      json({ total: 0, hits: [] }),
      json({
        total: 1,
        hits: [
          {
            id: 6,
            pageURL: "https://pixabay.com/photos/forest-6/",
            type: "photo",
            tags: "forest",
            previewURL: "https://cdn.pixabay.com/preview/6.jpg",
            webformatURL: "https://cdn.pixabay.com/web/6.jpg",
            largeImageURL: "https://cdn.pixabay.com/large/6.jpg",
            imageWidth: 3000,
            imageHeight: 2000,
            user: "Creator",
          },
        ],
      }),
    );

    await expect(
      findStockVisual("forest", { orientation: "landscape" }),
    ).resolves.toMatchObject({
      kind: "photo",
      pexelsId: 6,
      url: "https://cdn.pixabay.com/large/6.jpg",
    });
  });

  it("rejects an empty search phrase", async () => {
    vi.stubEnv("PIXABAY_API_KEY", "pb-key");
    await expect(
      findStockVisual("  ", { orientation: "portrait" }),
    ).rejects.toThrow(/search phrase is required/);
  });

  it("surfaces API quota errors and a missing key", async () => {
    vi.stubEnv("PIXABAY_API_KEY", "pb-key");
    stubFetch(json({}, 429));
    await expect(
      searchPixabayVideo("x", { orientation: "portrait" }),
    ).rejects.toThrow(/Pixabay API rate limit reached/);

    vi.stubEnv("PIXABAY_API_KEY", "");
    await expect(
      searchPixabayVideo("x", { orientation: "portrait" }),
    ).rejects.toThrow(/PIXABAY_API_KEY is not set/);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
