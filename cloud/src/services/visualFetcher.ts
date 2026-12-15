import type { VideoFormat } from "@/generated/prisma/enums";
import { optionalEnv, requireEnv } from "@/lib/env";
import { PipelineError, errorMessage } from "@/lib/errors";

/**
 * Scene visuals from two free sources:
 * - Pollinations.ai: AI-generated images.
 * - Pixabay: free stock videos and photos.
 *
 * Pixabay search responses are cached for 24 hours as required by its API rules.
 */

export type Orientation = "portrait" | "landscape";

export interface Canvas {
  width: number;
  height: number;
  orientation: Orientation;
}

export function canvasFor(format: VideoFormat): Canvas {
  return format === "SHORT"
    ? { width: 1080, height: 1920, orientation: "portrait" }
    : { width: 1920, height: 1080, orientation: "landscape" };
}

// ─────────────────────────────────────────────────────────────
// Pollinations.ai
// ─────────────────────────────────────────────────────────────

const MAX_PROMPT_CHARS = 900;

export interface PollinationsOptions {
  width: number;
  height: number;
  seed?: number;
  model?: string;
  timeoutMs?: number;
}

export interface GeneratedImage {
  bytes: Buffer;
  contentType: string;
  seed: number;
  sourceUrl: string;
}

export function randomSeed(): number {
  return Math.floor(Math.random() * 2_147_483_647);
}

export function buildPollinationsUrl(
  prompt: string,
  options: PollinationsOptions & { seed: number },
): string {
  const base = optionalEnv(
    "POLLINATIONS_IMAGE_URL",
    "https://image.pollinations.ai/prompt",
  ).replace(/\/+$/, "");

  const params = new URLSearchParams({
    width: String(options.width),
    height: String(options.height),
    seed: String(options.seed),
    model: options.model ?? optionalEnv("POLLINATIONS_MODEL", "flux"),
    nologo: "true",
    safe: "true",
  });

  const cleanPrompt = prompt.replace(/\s+/g, " ").trim().slice(0, MAX_PROMPT_CHARS);

  return `${base}/${encodeURIComponent(cleanPrompt)}?${params}`;
}

/** Generate an image and download it, so the render does not depend on Pollinations re-serving it. */
export async function generatePollinationsImage(
  prompt: string,
  options: PollinationsOptions,
): Promise<GeneratedImage> {
  if (!prompt.trim()) {
    throw new PipelineError("CONFLICT", "The scene has no visual prompt.");
  }

  const seed = options.seed ?? randomSeed();
  const sourceUrl = buildPollinationsUrl(prompt, { ...options, seed });
  const token = optionalEnv("POLLINATIONS_TOKEN");

  let res: Response;

  try {
    res = await fetch(sourceUrl, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      signal: AbortSignal.timeout(options.timeoutMs ?? 90_000),
    });
  } catch (error) {
    throw new PipelineError(
      "PROVIDER",
      `Pollinations request failed: ${errorMessage(error)}`,
      { cause: error },
    );
  }

  const contentType = res.headers.get("content-type") ?? "";

  if (!res.ok || !contentType.startsWith("image/")) {
    const detail = await res.text().catch(() => "");

    const hint =
      res.status === 429
        ? " (rate limited; wait a few seconds or set POLLINATIONS_TOKEN)"
        : res.status === 402
          ? " (payment required: set POLLINATIONS_TOKEN or use Pixabay visuals)"
          : "";

    throw new PipelineError(
      "PROVIDER",
      `Pollinations returned ${res.status} ${contentType}${hint}: ${detail.slice(0, 200)}`,
    );
  }

  const bytes = Buffer.from(await res.arrayBuffer());

  if (bytes.length < 2048) {
    throw new PipelineError(
      "PROVIDER",
      "Pollinations returned an unexpectedly small image.",
    );
  }

  return { bytes, contentType, seed, sourceUrl };
}

// ─────────────────────────────────────────────────────────────
// Pixabay
// ─────────────────────────────────────────────────────────────

const PIXABAY_API_BASE = "https://pixabay.com/api/";
const PIXABAY_VIDEO_API = "https://pixabay.com/api/videos/";

/**
 * Pixabay video rendition.
 */
interface PixabayVideoFile {
  url: string;
  width: number;
  height: number;
  size: number;
}

/**
 * Pixabay video result.
 */
interface PixabayVideo {
  id: number;
  pageURL: string;
  type: string;
  tags: string;
  duration: number;
  user: string;
  videos: {
    large?: PixabayVideoFile;
    medium?: PixabayVideoFile;
    small?: PixabayVideoFile;
    tiny?: PixabayVideoFile;
  };
}

/**
 * Pixabay photo result.
 */
interface PixabayPhoto {
  id: number;
  pageURL: string;
  type: string;
  tags: string;
  previewURL: string;
  webformatURL: string;
  largeImageURL: string;
  imageWidth: number;
  imageHeight: number;
  user: string;
}

/**
 * The existing pipeline expects this interface.
 *
 * The pexelsId property is retained for compatibility with the current
 * Lumen code. It now contains the Pixabay asset ID.
 */
export interface StockVisual {
  kind: "video" | "photo";
  url: string;
  previewUrl: string;
  width: number;
  height: number;
  durationSeconds: number | null;
  pexelsId: number;
  pageUrl: string;
  credit: string | null;
}

export interface StockSearchOptions {
  orientation: Orientation;
  minDurationSeconds?: number;
  excludeUrls?: string[];
}

/**
 * Make a Pixabay API request.
 *
 * Next.js caches successful search responses for 24 hours.
 * This helps respect Pixabay's API usage requirements.
 */
async function pixabayGet<T>(
  endpoint: string,
  params: Record<string, string>,
): Promise<T> {
  const key = requireEnv("PIXABAY_API_KEY");

  const searchParams = new URLSearchParams({
    key,
    ...params,
  });

  const url = `${endpoint}?${searchParams.toString()}`;

  let res: Response;

  try {
    res = await fetch(url, {
      next: { revalidate: 86_400 },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    if (error instanceof PipelineError) throw error;

    throw new PipelineError(
      "PROVIDER",
      `Pixabay request failed: ${errorMessage(error)}`,
      { cause: error },
    );
  }

  if (!res.ok) {
    const hint =
      res.status === 401 || res.status === 403
        ? " (check PIXABAY_API_KEY)"
        : res.status === 429
          ? " (Pixabay API rate limit reached)"
          : "";

    throw new PipelineError(
      "PROVIDER",
      `Pixabay returned ${res.status}${hint}`,
    );
  }

  return (await res.json()) as T;
}

// ─────────────────────────────────────────────────────────────
// Video selection
// ─────────────────────────────────────────────────────────────

/**
 * Select the Pixabay MP4 rendition closest to 1080p on its short side.
 *
 * Pixabay supplies large, medium, small and tiny renditions.
 * We prefer a rendition suitable for the final video without
 * unnecessarily selecting the largest available file.
 */
function pickPixabayVideoFile(
  video: PixabayVideo,
  orientation: Orientation,
): PixabayVideoFile | null {
  const files = [
    video.videos.large,
    video.videos.medium,
    video.videos.small,
    video.videos.tiny,
  ].filter((file): file is PixabayVideoFile => Boolean(file?.url));

  const candidates = files.filter((file) => {
    if (!file.width || !file.height) return false;

    return orientation === "portrait"
      ? file.height >= file.width
      : file.width >= file.height;
  });

  if (!candidates.length) return null;

  const targetShortSide = 1080;

  const score = (file: PixabayVideoFile) => {
    const shortSide = Math.min(file.width, file.height);

    return shortSide >= targetShortSide
      ? shortSide - targetShortSide
      : (targetShortSide - shortSide) * 4;
  };

  return candidates.sort((a, b) => score(a) - score(b))[0] ?? null;
}

/**
 * Search Pixabay for stock video.
 */
export async function searchPixabayVideo(
  query: string,
  options: StockSearchOptions,
): Promise<StockVisual | null> {
  const data = await pixabayGet<{ total: number; hits: PixabayVideo[] }>(
    PIXABAY_VIDEO_API,
    {
      q: query,
      per_page: "20",
      safesearch: "true",
      order: "popular",
    },
  );

  const exclude = new Set(options.excludeUrls ?? []);
  const minDuration = options.minDurationSeconds ?? 0;

  const eligible = (data.hits ?? [])
    .map((video) => ({
      video,
      file: pickPixabayVideoFile(video, options.orientation),
    }))
    .filter(({ file }) => file && !exclude.has(file.url));

  // Prefer clips long enough to cover the scene narration.
  const choice =
    eligible.find(({ video }) => video.duration >= minDuration) ??
    eligible[0];

  if (!choice?.file) return null;

  const file = choice.file;
  const video = choice.video;

  return {
    kind: "video",
    url: file.url,
    previewUrl: `https://i.vimeocdn.com/video/${video.id}_640x360.jpg`,
    width: file.width,
    height: file.height,
    durationSeconds: video.duration,
    pexelsId: video.id,
    pageUrl: video.pageURL,
    credit: video.user ?? null,
  };
}

// ─────────────────────────────────────────────────────────────
// Photo selection
// ─────────────────────────────────────────────────────────────

/**
 * Search Pixabay for stock photos.
 */
export async function searchPixabayPhoto(
  query: string,
  options: StockSearchOptions,
): Promise<StockVisual | null> {
  const orientation =
    options.orientation === "portrait" ? "vertical" : "horizontal";

  const data = await pixabayGet<{ total: number; hits: PixabayPhoto[] }>(
    PIXABAY_API_BASE,
    {
      q: query,
      orientation,
      image_type: "photo",
      per_page: "20",
      safesearch: "true",
      order: "popular",
    },
  );

  const exclude = new Set(options.excludeUrls ?? []);

  for (const photo of data.hits ?? []) {
    const url = photo.largeImageURL || photo.webformatURL;

    if (!url || exclude.has(url)) continue;

    return {
      kind: "photo",
      url,
      previewUrl: photo.webformatURL || photo.previewURL,
      width: photo.imageWidth,
      height: photo.imageHeight,
      durationSeconds: null,
      pexelsId: photo.id,
      pageUrl: photo.pageURL,
      credit: photo.user ?? null,
    };
  }

  return null;
}

// ─────────────────────────────────────────────────────────────
// Main stock visual search
// ─────────────────────────────────────────────────────────────

/**
 * Search for a stock video first.
 * If no suitable video exists, fall back to a stock photo.
 */
export async function findStockVisual(
  query: string,
  options: StockSearchOptions,
): Promise<StockVisual | null> {
  if (!query.trim()) {
    throw new PipelineError(
      "CONFLICT",
      "A search phrase is required for stock visuals.",
    );
  }

  return (
    (await searchPixabayVideo(query, options)) ??
    (await searchPixabayPhoto(query, options))
  );
}

/**
 * Backwards-compatible aliases.
 *
 * These allow existing imports or tests that still use the old Pexels
 * function names to continue working while the rest of the project
 * is migrated to Pixabay.
 */
export const searchPexelsVideo = searchPixabayVideo;
export const searchPexelsPhoto = searchPixabayPhoto;
