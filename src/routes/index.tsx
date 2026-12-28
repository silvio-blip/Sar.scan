import React from "react";
import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth-context";

export const Route = createFileRoute("/")({ component: Index });

function Index() {
  const { user, loading } = useAuth();
  if (loading) {
    // Sem spinner: preto imediato até saber login/scanner, sem flash.
    return <div className="min-h-screen bg-black" aria-hidden="true" />;
  }

  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to="/scanner" replace />;
}
