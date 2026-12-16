import { isOperator } from "@/lib/auth";
import { runVisualHealthChecks } from "@/services/visualHealth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(): Promise<Response> {
  if (!(await isOperator())) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const checks = await runVisualHealthChecks();
    return Response.json({ checks });
  } catch (error) {
    console.error("Visual health checks failed", error);

    return Response.json(
      { error: "Unable to complete visual health checks." },
      { status: 500 },
    );
  }
}
