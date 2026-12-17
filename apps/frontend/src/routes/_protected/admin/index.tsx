import { createFileRoute, Navigate } from "@tanstack/react-router";

export const Route = createFileRoute("/_protected/admin/")({
  component: RouteComponent,
});

function RouteComponent() {
  return <Navigate to="/settings" search={{ section: "system" }} replace />;
}
