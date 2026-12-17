import { createFileRoute } from "@tanstack/react-router";
import React, { useEffect } from "react";
import { PhotoListView } from "../../components/photolist/PhotoListView";
import { validateSearchPage } from "../../components/search/searchFilter";
import { useRecentSearches } from "../../components/search/useRecentSearches";
import { useSearchResults } from "../../components/search/useSearchResults";

export const Route = createFileRoute("/_protected/search/$query")({
  component: SearchView,
  validateSearch: validateSearchPage,
});

function SearchView() {
  const { query } = Route.useParams();
  const list = useSearchResults(query ?? "");
  // A word search is worth offering again on the blank search page (1.6.0.43).
  const { remember } = useRecentSearches();
  useEffect(() => {
    remember(query ?? "");
  }, [query, remember]);
  return <PhotoListView {...list} />;
}
