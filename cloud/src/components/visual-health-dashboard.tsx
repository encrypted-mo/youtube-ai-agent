"use client";

import { useState } from "react";
import {
  Activity,
  CheckCircle2,
  CircleAlert,
  Clock3,
  LoaderCircle,
  Play,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type CheckStatus =
  | "working"
  | "online"
  | "offline"
  | "failed"
  | "not_configured"
  | "not_tested";

interface HealthCheck {
  id: string;
  name: string;
  status: CheckStatus;
  message: string;
  checkedAt: string;
  lastSuccessAt?: string | null;
}

const STATUS_LABELS: Record<CheckStatus, string> = {
  working: "Working",
  online: "Online",
  offline: "Offline",
  failed: "Failed",
  not_configured: "Not configured",
  not_tested: "Not tested",
};

function StatusIcon({ status }: { status: CheckStatus }) {
  if (status === "working" || status === "online") {
    return <CheckCircle2 className="size-5 text-emerald-400" />;
  }

  if (status === "offline" || status === "not_configured") {
    return <CircleAlert className="size-5 text-amber-400" />;
  }

  if (status === "failed") {
    return <XCircle className="size-5 text-red-400" />;
  }

  return <Clock3 className="size-5 text-muted-foreground" />;
}

function statusVariant(status: CheckStatus) {
  if (status === "working" || status === "online") return "success";
  if (status === "failed") return "danger";
  if (status === "offline" || status === "not_configured") return "warning";
  return "neutral";
}

const STATUS_STYLES = {
  success: "border-emerald-400/20 bg-emerald-400/10 text-emerald-300",
  danger: "border-red-400/20 bg-red-400/10 text-red-300",
  warning: "border-amber-400/20 bg-amber-400/10 text-amber-300",
  neutral: "border-white/10 bg-white/[0.04] text-muted-foreground",
};

function formatDate(value?: string | null) {
  if (!value) return "No successful activity recorded";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";

  return date.toLocaleString();
}

export function VisualHealthDashboard() {
  const [checks, setChecks] = useState<HealthCheck[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function runChecks() {
    setLoading(true);
    setError("");

    try {
      const response = await fetch("/api/visual-health", {
        method: "POST",
        cache: "no-store",
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Unable to run health checks.");
      }

      setChecks(data.checks);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Something went wrong.",
      );
    } finally {
      setLoading(false);
    }
  }

  const operational = checks.filter(
    (check) => check.status === "working" || check.status === "online",
  ).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Activity className="size-4" />
            Visual infrastructure
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Check the availability and configuration of Lumen's visual engines
            and external workers.
          </p>
        </div>

        <Button onClick={runChecks} disabled={loading}>
          {loading ? (
            <LoaderCircle className="animate-spin" />
          ) : (
            <Play />
          )}
          {loading ? "Running checks..." : "Run all checks"}
        </Button>
      </div>

      {checks.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Card>
            <CardContent className="pt-5">
              <p className="text-sm text-muted-foreground">Systems checked</p>
              <p className="mt-1 text-2xl font-semibold">{checks.length}</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-5">
              <p className="text-sm text-muted-foreground">Operational</p>
              <p className="mt-1 text-2xl font-semibold text-emerald-400">
                {operational}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-5">
              <p className="text-sm text-muted-foreground">Need attention</p>
              <p className="mt-1 text-2xl font-semibold text-amber-400">
                {checks.length - operational}
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-400/20 bg-red-400/10 p-4 text-sm text-red-300">
          {error}
        </div>
      )}

      {checks.length === 0 && !loading && !error && (
        <Card>
          <CardContent className="flex flex-col items-center py-12 text-center">
            <Activity className="mb-3 size-9 text-muted-foreground" />
            <p className="font-medium">No health checks have been run</p>
            <p className="mt-1 max-w-md text-sm text-muted-foreground">
              Run the checks to see which visual systems are operational,
              offline or need configuration.
            </p>
          </CardContent>
        </Card>
      )}

      {loading && checks.length === 0 && (
        <Card>
          <CardContent className="flex items-center justify-center gap-3 py-12 text-sm text-muted-foreground">
            <LoaderCircle className="size-5 animate-spin" />
            Testing visual systems. This may take a little while...
          </CardContent>
        </Card>
      )}

      {checks.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          {checks.map((check) => {
            const variant = statusVariant(check.status);

            return (
              <Card key={check.id}>
                <CardHeader>
                  <div className="flex items-center gap-3">
                    <StatusIcon status={check.status} />
                    <CardTitle>{check.name}</CardTitle>
                  </div>

                  <Badge
                    variant="outline"
                    className={STATUS_STYLES[variant]}
                  >
                    {STATUS_LABELS[check.status]}
                  </Badge>
                </CardHeader>

                <CardContent className="space-y-3">
                  <p className="text-sm text-muted-foreground">
                    {check.message}
                  </p>

                  {check.lastSuccessAt !== undefined && (
                    <div className="border-t border-white/5 pt-3">
                      <p className="text-xs text-muted-foreground">
                        Last successful activity
                      </p>
                      <p className="mt-1 text-xs">
                        {formatDate(check.lastSuccessAt)}
                      </p>
                    </div>
                  )}

                  <div className="border-t border-white/5 pt-3">
                    <p className="text-xs text-muted-foreground">
                      Last checked: {formatDate(check.checkedAt)}
                    </p>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
