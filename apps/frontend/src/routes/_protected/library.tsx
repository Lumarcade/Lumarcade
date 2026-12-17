import { createFileRoute, Navigate } from "@tanstack/react-router";

export const Route = createFileRoute("/_protected/library")({
  component: RouteComponent,
});

function RouteComponent() {
  return <Navigate to="/settings" search={{ section: "library" }} replace />;
}
