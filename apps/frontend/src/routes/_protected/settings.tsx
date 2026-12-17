import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { UNIFIED_SECTIONS, UnifiedSettings } from "../../components/settings/UnifiedSettings";

export const Route = createFileRoute("/_protected/settings")({
  validateSearch: z.object({
    section: z.enum(UNIFIED_SECTIONS).optional().catch(undefined),
  }),
  component: RouteComponent,
});

function RouteComponent() {
  const { section } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <UnifiedSettings
      section={section}
      onSectionChange={next => {
        void navigate({ search: { section: next } });
      }}
    />
  );
}
