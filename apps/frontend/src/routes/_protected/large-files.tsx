import { createFileRoute, redirect } from "@tanstack/react-router";

/**
 * The Largest files page is gone (1.6.0.25): the main library page sorts by
 * size, length or time in its Filter, with the grid's lightbox and selection.
 * An old bookmark lands on that view instead of a 404.
 */
export const Route = createFileRoute("/_protected/large-files")({
  beforeLoad: () => {
    throw redirect({ to: "/", search: { sort: "size", desc: true } });
  },
});
