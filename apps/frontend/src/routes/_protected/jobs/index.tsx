import { createFileRoute, Navigate } from "@tanstack/react-router";

export const Route = createFileRoute("/_protected/jobs/")({
  component: UserJobsRedirect,
});

function UserJobsRedirect() {
  return <Navigate to="/settings" search={{ section: "tasks" }} replace />;
}
