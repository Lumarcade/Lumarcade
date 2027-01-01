import { useLocalSearchParams } from "expo-router";
import { MoviePlayerScreen } from "@/features/movies/MoviePlayerScreen";

export default function MoviePlayerRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <MoviePlayerScreen movieId={Number(id)} />;
}
