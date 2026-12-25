import type { Icon } from "@tabler/icons-react";
import {
  IconAlbum,
  IconArchive,
  IconArrowsShuffle,
  IconCalendarEvent,
  IconFaceId,
  IconLock,
  IconMapPin,
  IconPlayerPlay,
  IconSparkles,
  IconStar,
  IconTag,
  IconUserCircle,
  IconUsers,
  IconVideo,
} from "@tabler/icons-react";
import { z } from "zod";
import { isPrivateDoor } from "../../util/privateDoor";
import { STORAGE_KEYS, useStoredState } from "../../util/storage";
import { isNavItemActive } from "./navigation";

/**
 * Every sidebar entry except Photos ("/") and Trash ("/deleted") can be shown or tucked away
 * from "Customize sidebar". Shown entries render directly in the sidebar without a "Pinned" header.
 */
export const PINNABLE_DESTINATIONS = [
  { id: "videos", link: "/videos", icon: IconVideo, label: "sidemenu.videos", activePrefixes: ["/videos", "/photos"] },
  { id: "reels", link: "/reels", icon: IconPlayerPlay, label: "sidemenu.reels" },
  { id: "albums", link: "/album", icon: IconAlbum, label: "sidemenu.albums", activePrefixes: ["/album", "/faces"] },
  { id: "roam", link: "/roam", icon: IconArrowsShuffle, label: "sidemenu.roam" },
  { id: "sharing", link: "/sharing", icon: IconUsers, label: "sidemenu.sharing", requiresAuth: true },
  { id: "vault", link: "/vault", icon: IconLock, label: "sidemenu.privatespace", requiresAuth: true },
  { id: "favorites", link: "/favorites", icon: IconStar, label: "sidemenu.favorites" },
  { id: "memories", link: "/memories", icon: IconSparkles, label: "sidemenu.memories" },
  { id: "people", link: "/album/persons", icon: IconUserCircle, label: "sidemenu.people" },
  { id: "faces", link: "/faces", icon: IconFaceId, label: "sidemenu.facerecognition" },
  { id: "places", link: "/album/places", icon: IconMapPin, label: "sidemenu.places" },
  { id: "events", link: "/album/events", icon: IconCalendarEvent, label: "events" },
  { id: "things", link: "/album/things", icon: IconTag, label: "sidemenu.things" },
  { id: "archive", link: "/archived", icon: IconArchive, label: "sidemenu.archive" },
] as const satisfies ReadonlyArray<{
  id: string;
  link: string;
  icon: Icon;
  label: string;
  activePrefixes?: readonly string[];
  requiresAuth?: boolean;
}>;

export type PinnableDestination = (typeof PINNABLE_DESTINATIONS)[number];

const DestinationId = z.enum(PINNABLE_DESTINATIONS.map(destination => destination.id));
type DestinationId = z.infer<typeof DestinationId>;

export const DEFAULT_PINNED_IDS: DestinationId[] = ["sharing", "vault"];

const PinnedIds = z
  .array(z.string())
  .transform(ids => ids.filter((id): id is DestinationId => DestinationId.safeParse(id).success));

/** The visible customizable sidebar pages, in order, and a toggle; kept in this browser. */
export function usePinnedDestinations(isAuthenticated: boolean = true) {
  const [pinnedIds, setPinnedIds] = useStoredState<DestinationId[]>(
    STORAGE_KEYS.sidebarPinned,
    PinnedIds,
    DEFAULT_PINNED_IDS
  );
  const available = PINNABLE_DESTINATIONS.filter(
    destination =>
      destination.id !== "reels" &&
      destination.id !== "albums" &&
      (!("requiresAuth" in destination && destination.requiresAuth) || isAuthenticated)
  ).filter(destination => !isPrivateDoor() || (destination.id !== "sharing" && destination.id !== "vault"));
  const pinned = available.filter(destination => pinnedIds.includes(destination.id));
  const toggle = (id: DestinationId) =>
    setPinnedIds(previous => (previous.includes(id) ? previous.filter(other => other !== id) : [...previous, id]));
  return { available, pinned, isPinned: (id: DestinationId) => pinnedIds.includes(id), toggle };
}

/** The customizable page the path is on, preferring more specific paths (e.g. /album/persons over /album). */
export function activePinnedLink(pinned: readonly PinnableDestination[], pathname: string): string | null {
  const matches = pinned.filter(destination =>
    isNavItemActive(
      {
        link: destination.link,
        activePrefixes: "activePrefixes" in destination ? [...destination.activePrefixes] : undefined,
      },
      pathname
    )
  );
  if (matches.length === 0) return null;
  matches.sort((a, b) => b.link.length - a.link.length);
  return matches[0]?.link ?? null;
}
