import { createFileRoute, Navigate } from "@tanstack/react-router";
import { NsfwReviewPage } from "../../../components/review/NsfwReviewPage";
import { isPrivateDoor } from "../../../util/privateDoor";

function RouteComponent() {
  if (isPrivateDoor()) {
    return <Navigate to="/" replace />;
  }
  return <NsfwReviewPage />;
}

export const Route = createFileRoute("/_protected/review/nsfw")({
  component: RouteComponent,
});
