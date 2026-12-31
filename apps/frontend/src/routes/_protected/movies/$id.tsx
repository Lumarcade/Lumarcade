import { createFileRoute, Navigate } from "@tanstack/react-router";
import { MoviePlayerPage } from "../../../components/movies/MoviePlayerPage";
import { isPrivateDoor } from "../../../util/privateDoor";

function RouteComponent() {
  const { id } = Route.useParams();
  if (isPrivateDoor()) {
    return <Navigate to="/" replace />;
  }
  return <MoviePlayerPage movieId={Number(id)} />;
}

export const Route = createFileRoute("/_protected/movies/$id")({
  component: RouteComponent,
});
