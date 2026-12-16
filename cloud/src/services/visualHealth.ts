import { VisualSource } from "@/generated/prisma/enums";
import { optionalEnv } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { flowWorkerStatus } from "./flowWorker";
import {
  findStockVisual,
  generatePollinationsImage,
} from "./visualFetcher";

const WORKER_ONLINE_MS = 15 * 60 * 1000;

export interface VisualHealthCheck {
  id: string;
  name: string;
  status:
    | "working"
    | "online"
    | "offline"
    | "failed"
    | "not_configured"
    | "not_tested";
  message: string;
  checkedAt: string;
  lastSuccessAt?: string | null;
}

export async function recordExternalWorkerHeartbeat(
  engine: "PINTEREST" | "WAN2GP",
): Promise<void> {
  const now = new Date();

  await prisma.workerHeartbeat.upsert({
    where: { engine },
    create: { engine, seenAt: now },
    update: { seenAt: now },
  });
}

async function checkPollinations(): Promise<VisualHealthCheck> {
  const checkedAt = new Date().toISOString();

  try {
    const image = await generatePollinationsImage(
      "A simple cinematic ocean landscape for a visual systems test",
      { width: 512, height: 512, timeoutMs: 45_000 },
    );

    return {
      id: "pollinations",
      name: "Pollinations",
      status: "working",
      message: `Generated a test image successfully (${Math.round(image.bytes.length / 1024)} KB).`,
      checkedAt,
    };
  } catch (error) {
    return {
      id: "pollinations",
      name: "Pollinations",
      status: "failed",
      message:
        error instanceof Error ? error.message : "Image generation failed.",
      checkedAt,
    };
  }
}

async function checkPixabay(): Promise<VisualHealthCheck> {
  const checkedAt = new Date().toISOString();

  if (!optionalEnv("PIXABAY_API_KEY")) {
    return {
      id: "pixabay",
      name: "Pixabay",
      status: "not_configured",
      message: "PIXABAY_API_KEY is missing.",
      checkedAt,
    };
  }

  try {
    const visual = await findStockVisual("ocean waves", {
      orientation: "landscape",
      minDurationSeconds: 0,
    });

    if (!visual) {
      throw new Error("Pixabay returned no suitable results.");
    }

    const response = await fetch(visual.url, {
      headers: { Range: "bytes=0-1023" },
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });

    await response.body?.cancel();

    if (!response.ok && response.status !== 206) {
      throw new Error(
        `The Pixabay asset returned HTTP ${response.status}.`,
      );
    }

    return {
      id: "pixabay",
      name: "Pixabay",
      status: "working",
      message: `Search and asset access succeeded. Found a ${visual.kind}.`,
      checkedAt,
    };
  } catch (error) {
    return {
      id: "pixabay",
      name: "Pixabay",
      status: "failed",
      message:
        error instanceof Error ? error.message : "Pixabay check failed.",
      checkedAt,
    };
  }
}

async function getLastSuccessfulClip(
  where: { visualSource?: VisualSource; aiClipEngine?: string },
): Promise<string | null> {
  const scene = await prisma.scene.findFirst({
    where: {
      ...where,
      videoClipUrl: { not: null },
    },
    orderBy: { updatedAt: "desc" },
    select: { updatedAt: true },
  });

  return scene?.updatedAt.toISOString() ?? null;
}

async function checkWorker(
  engine: "PINTEREST" | "WAN2GP",
): Promise<VisualHealthCheck> {
  const checkedAt = new Date().toISOString();
  const secretName = `${engine}_WORKER_SECRET`;
  const name = engine === "WAN2GP" ? "Wan2GP (Colab)" : "Pinterest";

  if (!optionalEnv(secretName)) {
    return {
      id: engine.toLowerCase(),
      name,
      status: "not_configured",
      message: `${secretName} is missing.`,
      checkedAt,
    };
  }

  try {
    const heartbeat = await prisma.workerHeartbeat.findUnique({
      where: { engine },
    });

    const lastSuccessAt = await getLastSuccessfulClip({
      visualSource:
        engine === "WAN2GP"
          ? VisualSource.WAN2GP
          : VisualSource.PINTEREST,
    });

    if (!heartbeat) {
      return {
        id: engine.toLowerCase(),
        name,
        status: "offline",
        message: "No worker check-in has been recorded yet.",
        checkedAt,
        lastSuccessAt,
      };
    }

    const age = Date.now() - heartbeat.seenAt.getTime();
    const online = age <= WORKER_ONLINE_MS;

    return {
      id: engine.toLowerCase(),
      name,
      status: online ? "online" : "offline",
      message: online
        ? `Worker checked in ${Math.max(0, Math.round(age / 60_000))} minute(s) ago.`
        : `Last check-in was ${Math.round(age / 60_000)} minutes ago.`,
      checkedAt,
      lastSuccessAt,
    };
  } catch (error) {
    return {
      id: engine.toLowerCase(),
      name,
      status: "failed",
      message:
        error instanceof Error ? error.message : "Worker check failed.",
      checkedAt,
    };
  }
}

async function checkFlow(): Promise<VisualHealthCheck> {
  const checkedAt = new Date().toISOString();

  if (!optionalEnv("FLOW_WORKER_SECRET")) {
    return {
      id: "flow",
      name: "Google Flow",
      status: "not_configured",
      message: "FLOW_WORKER_SECRET is missing.",
      checkedAt,
    };
  }

  try {
    const worker = await flowWorkerStatus();
    const lastSuccessAt = await getLastSuccessfulClip({
      aiClipEngine: "FLOW",
    });

    return {
      id: "flow",
      name: "Google Flow",
      status: worker.online ? "online" : "offline",
      message: worker.online
        ? `Worker is online. Credits reported: ${worker.creditsLeft ?? "unknown"}.`
        : "No active Flow worker check-in. Start the Flow worker on its computer.",
      checkedAt,
      lastSuccessAt,
    };
  } catch (error) {
    return {
      id: "flow",
      name: "Google Flow",
      status: "failed",
      message:
        error instanceof Error ? error.message : "Flow check failed.",
      checkedAt,
    };
  }
}

function checkMuapi(): VisualHealthCheck {
  const checkedAt = new Date().toISOString();
  const configured = Boolean(optionalEnv("MUAPI_API_KEY"));

  return {
    id: "muapi",
    name: "Muapi",
    status: configured ? "not_tested" : "not_configured",
    message: configured
      ? "API key is configured. Live generation was not tested because it may incur charges."
      : "MUAPI_API_KEY is missing.",
    checkedAt,
  };
}

export async function runVisualHealthChecks(): Promise<
  VisualHealthCheck[]
> {
  const results = await Promise.all([
    checkPollinations(),
    checkPixabay(),
    checkWorker("PINTEREST"),
    checkWorker("WAN2GP"),
    checkFlow(),
  ]);

  results.push(checkMuapi());
  return results;
}
