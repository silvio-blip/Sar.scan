import React from "react";
import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth-context";
import { Loader2 } from "lucide-react";

export const Route = createFileRoute("/")({ component: Index });

function Index() {
  const { user, loading, profileLoading, needsOnboarding } = useAuth();
  if (loading || (user && (profileLoading || needsOnboarding === null))) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-black">
        <Loader2 className="size-12 animate-spin text-white" />
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;
  if (needsOnboarding) return <Navigate to="/onboarding" replace />;
  return <Navigate to="/scanner" replace />;
}
