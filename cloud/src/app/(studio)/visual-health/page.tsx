import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { VisualHealthDashboard } from "@/components/visual-health-dashboard";

export const metadata: Metadata = {
  title: "Visual Systems Health",
};

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export default function VisualHealthPage() {
  return (
    <>
      <PageHeader
        title="Visual Systems Health"
        description="Monitor Lumen's visual engines, external workers and media providers."
      />
      <VisualHealthDashboard />
    </>
  );
}
