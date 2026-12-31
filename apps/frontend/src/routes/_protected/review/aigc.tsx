import { createFileRoute, Navigate } from "@tanstack/react-router";
import { AigcReviewPage } from "../../../components/review/AigcReviewPage";
import { isPrivateDoor } from "../../../util/privateDoor";

function RouteComponent() {
  if (isPrivateDoor()) {
    return <Navigate to="/" replace />;
  }
  return <AigcReviewPage />;
}

export const Route = createFileRoute("/_protected/review/aigc")({
  component: RouteComponent,
});
