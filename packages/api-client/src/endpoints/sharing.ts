import * as S from "../schemas";
import { fetchAllPages } from "../transport/pages";
import type { ApiClient } from "../transport/types";
import { buildQuery, parseResponse } from "../util/parse";
import { photoSelection, type SelectAllPhotos } from "./shared";

/* ---- photo links (one photo shared by URL, issue #2028) ---------------- */

/** Create (or return the existing), rotate or revoke one photo's public link; answers the link. */
export async function setPhotoShareLink(
  client: ApiClient,
  photoId: string,
  action: S.PhotoShareAction,
  expiresAt?: string | null,
  onlyIfOpen = false,
): Promise<S.PhotoShare> {
  const res = await client.post<unknown>("/photo/share", {
    photo_id: photoId,
    action,
    ...(expiresAt === undefined ? {} : { expires_at: expiresAt }),
    ...(onlyIfOpen ? { only_if_open: true } : {}),
  });
  return parseResponse(S.PhotoShareResponse, res, "photo share").share;
}

/** The user's active photo links, newest first. */
export async function fetchPhotoShareLinks(
  client: ApiClient,
): Promise<S.PhotoShareLink[]> {
  const res = await client.get<unknown>("/photo/share/list");
  return parseResponse(S.PhotoShareListResponse, res, "photo shares").results;
}

/** A photo shared by link, for a visitor without a session. ApiError 404 for an unknown or revoked link. */
export async function fetchSharedPhoto(
  client: ApiClient,
  slug: string,
): Promise<S.SharedPhoto> {
  const res = await client.get<unknown>(
    `/public/photo/${encodeURIComponent(slug)}/`,
  );
  return parseResponse(S.SharedPhotoResponse, res, "shared photo").results;
}

/**
 * The first `pageSize` of my own public photos, newest first, and how many there are (`count`).
 * Other users' public photos are not in it.
 */
export async function fetchMyPublicPhotos(
  client: ApiClient,
  pageSize: number,
): Promise<S.MyPublicPhotosResponse> {
  const res = await client.get<unknown>(
    `/photos/public/${buildQuery({ page_size: pageSize })}`,
  );
  return parseResponse(S.MyPublicPhotosResponse, res, "my public photos");
}

/* ---- sharing ----------------------------------------------------------- */

/**
 * The shared photo lists render as one grid that can hold thousands of photos: read them in the
 * largest pages the server allows (1000, backend api/drf/pagination.py) rather than its default 100.
 */
const SHARED_PHOTOS_PAGE = buildQuery({ page_size: 1000 });

export async function fetchSharedPhotosByMe(
  client: ApiClient,
): Promise<S.SharedPhotosResponse["results"]> {
  const results = await fetchAllPages(
    client,
    `/photos/shared/fromme/${SHARED_PHOTOS_PAGE}`,
  );
  return parseResponse(
    S.SharedPhotosResponse,
    { results },
    "shared photos by me",
  ).results;
}

export async function fetchSharedPhotosWithMe(
  client: ApiClient,
): Promise<S.SharedToMePhotosResponse["results"]> {
  const results = await fetchAllPages(
    client,
    `/photos/shared/tome/${SHARED_PHOTOS_PAGE}`,
  );
  return parseResponse(
    S.SharedToMePhotosResponse,
    { results },
    "shared photos with me",
  ).results;
}

/** What "Shared with you" groups the shared photos by (#2721, #2722). */
export type SharedGroupKind = "places" | "things";

/** The places or things of the photos shared with me, one entry per title. */
export async function fetchSharedGroupsWithMe(
  client: ApiClient,
  kind: SharedGroupKind,
): Promise<S.SharedGroupsResponse["results"]> {
  const results = await fetchAllPages(client, `/photos/shared/tome/${kind}/`);
  return parseResponse(
    S.SharedGroupsResponse,
    { results },
    `shared ${kind} with me`,
  ).results;
}

/** The photos shared with me under one place or thing title; a 404 once none are left. */
export async function fetchSharedGroupPhotos(
  client: ApiClient,
  kind: SharedGroupKind,
  title: string,
): Promise<S.SharedToMePhotosResponse["results"]> {
  const query = buildQuery({ title, page_size: 1000 });
  const results = await fetchAllPages(
    client,
    `/photos/shared/tome/${kind}/photos/${query}`,
  );
  return parseResponse(
    S.SharedToMePhotosResponse,
    { results },
    `shared ${kind} photos`,
  ).results;
}

/** The named people on the photos shared with me, one entry per owner and person. */
export async function fetchSharedPeopleWithMe(
  client: ApiClient,
): Promise<S.SharedPeopleResponse["results"]> {
  const results = await fetchAllPages(client, "/photos/shared/tome/people/");
  return parseResponse(
    S.SharedPeopleResponse,
    { results },
    "shared people with me",
  ).results;
}

/** The photos shared with me that show one of those people; a 404 once none are left. */
export async function fetchSharedPersonPhotos(
  client: ApiClient,
  personId: number,
): Promise<S.SharedToMePhotosResponse["results"]> {
  const query = buildQuery({ person: personId, page_size: 1000 });
  const results = await fetchAllPages(
    client,
    `/photos/shared/tome/people/photos/${query}`,
  );
  return parseResponse(
    S.SharedToMePhotosResponse,
    { results },
    "shared person photos",
  ).results;
}

/* ---- public gallery (#434) --------------------------------------------- */

/** The gallery's filters as query parameters; an unset one is left out. */
function galleryQuery(
  filter: S.GalleryFilter,
  extra: Record<string, number> = {},
): string {
  return buildQuery({
    owner: filter.owner,
    place: filter.place,
    person: filter.person,
    ...extra,
  });
}

/** Whether the public gallery is open to me and how much it shows; a 404 ApiError while it is closed. */
export async function fetchGallery(client: ApiClient): Promise<S.Gallery> {
  const res = await client.get<unknown>("/gallery/");
  return parseResponse(S.Gallery, res, "public gallery");
}

/**
 * The gallery's timeline as day groups with no photos yet, the shape the photo lists lay out: a
 * day's `numberOfItems` is its photo count, and the photos without a date come last (id 1).
 */
export async function fetchGalleryDays(
  client: ApiClient,
  filter: S.GalleryFilter = {},
): Promise<S.IncompleteDatePhotosGroup[]> {
  const res = await client.get<unknown>(
    `/gallery/days/${galleryQuery(filter)}`,
  );
  return parseResponse(S.GalleryDaysResponse, res, "gallery days").results.map(
    (day) => ({
      id: day.id,
      date: day.date,
      location: day.location,
      incomplete: true,
      numberOfItems: day.photo_count,
      items: [],
    }),
  );
}

/** One page (100 photos) of a day of the gallery's timeline. */
export async function fetchGalleryDayPhotos(
  client: ApiClient,
  day: number,
  page: number,
  filter: S.GalleryFilter = {},
): Promise<S.GalleryPhotosResponse> {
  const res = await client.get<unknown>(
    `/gallery/photos/${galleryQuery(filter, { day, page })}`,
  );
  return parseResponse(S.GalleryPhotosResponse, res, "gallery photos");
}

/** The towns of the gallery's photos, most photos first. */
export async function fetchGalleryPlaces(
  client: ApiClient,
  owner?: number,
): Promise<S.GalleryPlace[]> {
  const results = await fetchAllPages(
    client,
    `/gallery/places/${buildQuery({ owner })}`,
  );
  return parseResponse(S.GalleryPlacesResponse, { results }, "gallery places")
    .results;
}

/** The named people of the gallery's photos, one entry per photographer and person. */
export async function fetchGalleryPeople(
  client: ApiClient,
  owner?: number,
): Promise<S.GalleryPerson[]> {
  const results = await fetchAllPages(
    client,
    `/gallery/people/${buildQuery({ owner })}`,
  );
  return parseResponse(S.GalleryPeopleResponse, { results }, "gallery people")
    .results;
}

/** The users who take part, most photos first. */
export async function fetchGalleryPhotographers(
  client: ApiClient,
): Promise<S.GalleryPhotographer[]> {
  const results = await fetchAllPages(client, "/gallery/photographers/");
  return parseResponse(
    S.GalleryPhotographersResponse,
    { results },
    "gallery photographers",
  ).results;
}

/** Admin: what the gallery shows once it is open, whatever it is set to now. */
export async function fetchGalleryPreview(
  client: ApiClient,
): Promise<S.GalleryPreview> {
  const res = await client.get<unknown>("/gallery/preview/");
  return parseResponse(S.GalleryPreview, res, "gallery preview");
}

export async function fetchSharedAlbumsByMe(
  client: ApiClient,
): Promise<S.SharedAlbumsResponse["results"]> {
  const results = await fetchAllPages(client, "/albums/user/shared/fromme/");
  return parseResponse(
    S.SharedAlbumsResponse,
    { results },
    "shared albums by me",
  ).results;
}

export async function fetchSharedAlbumsWithMe(
  client: ApiClient,
): Promise<S.SharedAlbumsResponse["results"]> {
  const results = await fetchAllPages(client, "/albums/user/shared/tome/");
  return parseResponse(
    S.SharedAlbumsResponse,
    { results },
    "shared albums with me",
  ).results;
}

/** Share (or unshare) photos to another user, by hash or selected-all; `count` is the photos changed. */
export async function setPhotosShared(
  client: ApiClient,
  imageHashes: string[],
  targetUserId: number,
  shared: boolean,
  selectAll?: SelectAllPhotos,
): Promise<S.BulkPhotoMutationResponse> {
  const res = await client.post<unknown>("/photosedit/share/", {
    ...photoSelection(imageHashes, selectAll),
    val_shared: shared,
    target_user_id: targetUserId,
  });
  return parseResponse(S.BulkPhotoMutationResponse, res, "share photos");
}

/**
 * Share (or unshare) a user album to another user; answers the album's card. With `role` (#464)
 * the user can view, or also add their own photos; leaving the contributors takes the photos they
 * added out of the album. Without it, a member keeps their role and a new one only views.
 */
export async function setUserAlbumShared(
  client: ApiClient,
  albumId: number | string,
  targetUserId: number | string,
  shared: boolean,
  role?: S.AlbumRole,
): Promise<S.UserAlbumInfo> {
  const res = await client.post<unknown>("/useralbum/share/", {
    album_id: String(albumId),
    target_user_id: String(targetUserId),
    shared,
    ...(role === undefined ? {} : { role }),
  });
  return parseResponse(S.UserAlbumInfo, res, "share user album");
}

/**
 * Add photos of your own to an album you own or contribute to (#464); they stay yours, the album
 * only links them. Any id that is not your photo refuses the whole request (400).
 */
export async function addPhotosToAlbum(
  client: ApiClient,
  albumId: number | string,
  photoIds: string[],
  selectAll?: SelectAllPhotos,
): Promise<S.AlbumPhotosChanged> {
  const body = selectAll
    ? {
        select_all: true,
        query: selectAll.query ?? {},
        excluded_hashes: selectAll.excludedHashes ?? [],
      }
    : { photos: photoIds };
  const res = await client.post<unknown>(
    `/albums/user/${albumId}/photos/add/`,
    body,
  );
  return parseResponse(S.AlbumPhotosChanged, res, "add photos to album");
}

/**
 * Take photos out of an album (#464); they stay in their owner's library. The owner takes out any
 * photo, a contributor only their own (403 otherwise).
 */
export async function removePhotosFromAlbum(
  client: ApiClient,
  albumId: number | string,
  photoIds: string[],
): Promise<S.AlbumPhotosChanged> {
  const res = await client.post<unknown>(
    `/albums/user/${albumId}/photos/remove/`,
    {
      photos: photoIds,
    },
  );
  return parseResponse(S.AlbumPhotosChanged, res, "remove photos from album");
}

/** Set your own switches in an album shared with you: what members see of the photos you add. */
export async function setAlbumMembership(
  client: ApiClient,
  albumId: number | string,
  switches: Partial<S.AlbumMemberSwitches>,
): Promise<S.AlbumMemberSwitches> {
  const res = await client.patch<unknown>(
    `/albums/user/${albumId}/membership/`,
    switches,
  );
  return parseResponse(S.AlbumMemberSwitches, res, "set album membership");
}

/** Who one of your people is shared with (#668). */
export async function fetchPersonSharing(
  client: ApiClient,
  personId: number,
): Promise<S.PersonSharing> {
  const res = await client.get<unknown>(`/persons/${personId}/sharing/`);
  return parseResponse(S.PersonSharing, res, "person sharing");
}

/**
 * Share one of your people with exactly `recipientIds` (none unshares). Sharing a person nobody had
 * shows the photos labelled with it now; later ones wait for your review.
 */
export async function setPersonSharing(
  client: ApiClient,
  personId: number,
  body: {
    recipient_ids: number[];
    share_location?: boolean;
    share_other_people?: boolean;
  },
): Promise<S.PersonSharing> {
  const res = await client.request<unknown>(`/persons/${personId}/sharing/`, {
    method: "PUT",
    body,
  });
  return parseResponse(S.PersonSharing, res, "set person sharing");
}

/** The first page of the photos of a shared person that wait for your review. */
export async function fetchPersonSharingPending(
  client: ApiClient,
  personId: number,
): Promise<S.PersonSharePendingPage> {
  const res = await client.get<unknown>(
    `/persons/${personId}/sharing/pending/`,
  );
  return parseResponse(S.PersonSharePendingPage, res, "person sharing pending");
}

/** Show photos of a shared person to its recipients (`approve`), or keep them back (`decline`). */
export async function reviewPersonSharing(
  client: ApiClient,
  personId: number,
  approve: string[],
  decline: string[],
): Promise<S.PersonSharing> {
  const res = await client.post<unknown>(
    `/persons/${personId}/sharing/review/`,
    { approve, decline },
  );
  return parseResponse(S.PersonSharing, res, "review person sharing");
}

function threadPath(albumId: number | string, photoId: string) {
  return `/albums/user/${albumId}/photos/${photoId}/`;
}

/** The comments on a photo in an album you own or are a member of (#262), oldest first, every page. */
export async function fetchAlbumPhotoComments(
  client: ApiClient,
  albumId: number | string,
  photoId: string,
): Promise<S.AlbumComment[]> {
  const rows = await fetchAllPages(
    client,
    `${threadPath(albumId, photoId)}comments/`,
  );
  return parseResponse(S.AlbumComment.array(), rows, "album photo comments");
}

/** Comment on a photo in an album; plain text. 403 `comments_off` when the owner turned comments off. */
export async function addAlbumPhotoComment(
  client: ApiClient,
  albumId: number | string,
  photoId: string,
  text: string,
): Promise<S.AlbumComment> {
  const res = await client.post<unknown>(
    `${threadPath(albumId, photoId)}comments/`,
    { text },
  );
  return parseResponse(S.AlbumComment, res, "add album photo comment");
}

/** Rewrite your own comment. */
export async function editAlbumPhotoComment(
  client: ApiClient,
  albumId: number | string,
  photoId: string,
  commentId: number,
  text: string,
): Promise<S.AlbumComment> {
  const res = await client.patch<unknown>(
    `${threadPath(albumId, photoId)}comments/${commentId}/`,
    { text },
  );
  return parseResponse(S.AlbumComment, res, "edit album photo comment");
}

/** Delete a comment: your own, or any in an album you own. */
export async function deleteAlbumPhotoComment(
  client: ApiClient,
  albumId: number | string,
  photoId: string,
  commentId: number,
): Promise<void> {
  await client.delete(`${threadPath(albumId, photoId)}comments/${commentId}/`);
}

/** The hearts on a photo in an album. */
export async function fetchAlbumPhotoLikes(
  client: ApiClient,
  albumId: number | string,
  photoId: string,
): Promise<S.AlbumLikes> {
  const res = await client.get<unknown>(
    `${threadPath(albumId, photoId)}likes/`,
  );
  return parseResponse(S.AlbumLikes, res, "album photo likes");
}

/** Heart (true) or un-heart a photo in an album; answers the hearts after the change. */
export async function setAlbumPhotoLiked(
  client: ApiClient,
  albumId: number | string,
  photoId: string,
  liked: boolean,
): Promise<S.AlbumLikes> {
  const path = `${threadPath(albumId, photoId)}likes/`;
  const res = await client.request<unknown>(path, {
    method: liked ? "PUT" : "DELETE",
  });
  return parseResponse(S.AlbumLikes, res, "set album photo liked");
}

/** The album owner's ceiling: what members may see of the album's photos (#464). */
export async function setAlbumMemberCeiling(
  client: ApiClient,
  albumId: number | string,
  ceiling: S.AlbumMemberCeiling,
): Promise<S.UserAlbumRenameResponse> {
  const res = await client.patch<unknown>(`/albums/user/${albumId}/`, ceiling);
  return parseResponse(
    S.UserAlbumRenameResponse,
    res,
    "set what album members see",
  );
}

/**
 * Leave an album someone shared with you: it drops off your "Shared with me" list, while the
 * owner and the other recipients keep it. Answers 204; 404 for an album not shared with you.
 */
/* ---- library shares (a whole library, read-only, #2731) ---------------- */

/** The library shares I gave and the ones I received, every page. */
export async function fetchLibraryShares(
  client: ApiClient,
): Promise<S.LibraryShare[]> {
  const results = await fetchAllPages(client, "/library-shares/");
  return parseResponse(S.LibrarySharesResponse, { results }, "library shares")
    .results;
}

/** Share my library with `recipientId`; 409 `library_already_shared` when it already is. */
export async function createLibraryShare(
  client: ApiClient,
  recipientId: number,
  switches: Partial<S.LibraryShareSwitches> = {},
): Promise<S.LibraryShare> {
  const res = await client.post<unknown>("/library-shares/", {
    recipient_id: recipientId,
    ...switches,
  });
  return parseResponse(S.LibraryShare, res, "library share");
}

/**
 * Change a library share: the owner its `share_*` switches, the recipient `show_in_timeline`.
 * A switch of the other side is a 400.
 */
export async function updateLibraryShare(
  client: ApiClient,
  shareId: number,
  patch: Partial<
    S.LibraryShareSwitches & Pick<S.LibraryShare, "show_in_timeline">
  >,
): Promise<S.LibraryShare> {
  const res = await client.patch<unknown>(`/library-shares/${shareId}/`, patch);
  return parseResponse(S.LibraryShare, res, "library share");
}

/** The owner stops sharing, or the recipient leaves. Answers 204. */
export async function deleteLibraryShare(
  client: ApiClient,
  shareId: number,
): Promise<void> {
  await client.delete(`/library-shares/${shareId}/`);
}

export async function leaveSharedAlbum(
  client: ApiClient,
  albumId: number | string,
): Promise<void> {
  await client.post("/useralbum/leave/", { album_id: String(albumId) });
}

/* ---- public links ------------------------------------------------------ */

/** Make photos (by hash or selected-all) public, so they show in the owner's public gallery, or private. */
export async function setPhotosPublic(
  client: ApiClient,
  imageHashes: string[],
  isPublic: boolean,
  selectAll?: SelectAllPhotos,
): Promise<S.BulkPhotoMutationResponse> {
  const res = await client.post<unknown>("/photosedit/makepublic/", {
    ...photoSelection(imageHashes, selectAll),
    val_public: isPublic,
  });
  return parseResponse(S.BulkPhotoMutationResponse, res, "make photos public");
}

/** Toggle a user album's public link (optionally with slug, expiry and per-album sharing options). */
export async function setUserAlbumPublic(
  client: ApiClient,
  args: {
    albumId: number | string;
    isPublic: boolean;
    slug?: string;
    expiresAt?: string | null;
    sharingOptions?: S.PublicSharingOptions;
    onlyIfOpen?: boolean;
  },
): Promise<S.SetUserAlbumPublicResponse> {
  const res = await client.post<unknown>("/useralbum/makepublic", {
    album_id: String(args.albumId),
    val_public: args.isPublic,
    slug: args.slug,
    expires_at: args.expiresAt,
    sharing_options: args.sharingOptions,
    ...(args.onlyIfOpen ? { only_if_open: true } : {}),
  });
  return parseResponse(
    S.SetUserAlbumPublicResponse,
    res,
    "make user album public",
  );
}
