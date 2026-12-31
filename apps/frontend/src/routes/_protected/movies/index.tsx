import { createFileRoute, Navigate } from "@tanstack/react-router";
import { MovieLibraryPage } from "../../../components/movies/MovieLibraryPage";
import { isPrivateDoor } from "../../../util/privateDoor";

function RouteComponent() {
  if (isPrivateDoor()) {
    return <Navigate to="/" replace />;
  }
  return <MovieLibraryPage />;
}

export const Route = createFileRoute("/_protected/movies/")({
  component: RouteComponent,
});
