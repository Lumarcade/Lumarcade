import type { BulkPhotoQuery, PhotoOrder, SearchSort, User } from "@librephotos/api-client";
import type { useAccessToken } from "../../api_client/auth/hooks";
import type { SizeCap } from "./DefaultHeader";
import { isSizeSort } from "./photoSort";

export function isFirstTimeSetupView(
  isLoading: boolean,
  pathname: string,
  auth: ReturnType<typeof useAccessToken>["data"],
  userSelfDetails: Pick<User, "scan_directory"> | undefined
): boolean {
  if (isLoading || pathname !== "/" || !auth?.access?.is_admin) return false;
  return !userSelfDetails?.scan_directory;
}

/** Whether the list can be selected: not a read-only view, except a contributor's album (#464). */
export function canSelectPhotos(isPublic: boolean, contributor: boolean | undefined): boolean {
  return !isPublic || contributor === true;
}

/** Days follow the user's photo order (#2712), an event's always read oldest first; a flat list has none. */
export function listPhotoOrder(isDateView: boolean, eventOrder: boolean | undefined): "setting" | "events" | undefined {
  if (!isDateView) return undefined;
  return eventOrder === true ? "events" : "setting";
}

/** The count line says "Oldest first" where the user's order puts the days that way. */
function showsOldestFirst(listOrder: "setting" | "events" | undefined, userOrder: PhotoOrder): boolean {
  return listOrder === "setting" && userOrder === "oldest";
}

export function pageOrSettingOldestFirst(
  listOrder: "setting" | "events" | undefined,
  userOrder: PhotoOrder,
  sort: SearchSort | undefined,
  isDateView: boolean
): boolean {
  if (sort === undefined) return showsOldestFirst(listOrder, userOrder);
  return isDateView && sort === "oldest";
}

export function sizeSortCap(
  sort: SearchSort | undefined,
  shown: number,
  total: number | undefined
): SizeCap | undefined {
  if (sort === undefined || !isSizeSort(sort) || total === undefined || total <= shown) return undefined;
  return { sort, shown, total };
}

export function selectAllScope(
  listed: number,
  total: number | undefined,
  query: BulkPhotoQuery | undefined
): { total: number; query: BulkPhotoQuery | undefined } {
  if (total !== undefined && total > listed) return { total, query: undefined };
  return { total: listed, query };
}

/** Still loading: the parent's data, or (outside public pages) who is looking. */
export function isListLoading(loading: boolean, isPublic: boolean, userDetailsLoading: boolean): boolean {
  return loading || (!isPublic && userDetailsLoading);
}
