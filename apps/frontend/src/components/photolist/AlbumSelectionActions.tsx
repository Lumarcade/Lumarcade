import { Menu } from "@mantine/core";
import { IconPhoto, IconShare, IconUserMinus } from "@tabler/icons-react";
import React from "react";
import { useTranslation } from "react-i18next";
import { ICON_SIZE } from "../../uiConstants";
import { isPrivateDoor } from "../../util/privateDoor";
import { DisabledReason } from "../common/DisabledReason";

/** The album pages whose own actions the selection menu offers. */
export type AlbumPageKind = "person" | "useralbum" | "event";

/** The album page `pathname` is, if it is one. */
export function albumPageKind(pathname: string): AlbumPageKind | undefined {
  if (pathname.startsWith("/album/persons/")) return "person";
  if (pathname.startsWith("/album/user/")) return "useralbum";
  if (pathname.startsWith("/album/events/")) return "event";
  return undefined;
}

type Props = Readonly<{
  kind: AlbumPageKind;
  selectedCount: number;
  selectAllMode: boolean;
  onSetCover: () => void;
  onShareAlbum: () => void;
  onRemoveFromPerson: () => void;
}>;

/**
 * The "Album Actions" section of the selection menu: the selected photo as cover (a person, a user
 * album or an event, #429), album sharing and removing photos from a person.
 */
export function AlbumSelectionActions(props: Props) {
  const { t } = useTranslation();
  const { kind, selectedCount, selectAllMode } = props;
  // Takes a list of photo ids; the select-all query is not supported.
  let removeFromPersonReason: string | undefined;
  if (selectAllMode) removeFromPersonReason = t("selectionactions.removefrompersonselectall");
  else if (selectedCount === 0) removeFromPersonReason = t("selectionactions.selectphotosfirst");
  // The selected photo becomes the cover; the picker for any photo is in the page's "⋮" (#2240).
  let coverReason: string | undefined;
  if (selectedCount > 1 || selectAllMode) coverReason = t("selectionactions.albumcovermultiselect");
  else if (selectedCount === 0) coverReason = t("selectionactions.albumcoverpickinmenu");

  return (
    <>
      <Menu.Divider />

      <Menu.Label>{t("selectionactions.albumactions")}</Menu.Label>

      <DisabledReason reason={coverReason} position="left">
        <Menu.Item leftSection={<IconPhoto size={ICON_SIZE.menu} />} onClick={props.onSetCover}>
          {t("selectionactions.albumcover")}
        </Menu.Item>
      </DisabledReason>

      {kind === "useralbum" && !isPrivateDoor() && (
        <Menu.Item leftSection={<IconShare size={ICON_SIZE.menu} />} onClick={props.onShareAlbum}>
          {t("selectionactions.sharing")}
        </Menu.Item>
      )}

      {kind === "person" && (
        <DisabledReason reason={removeFromPersonReason} position="left">
          <Menu.Item
            color="red"
            leftSection={<IconUserMinus size={ICON_SIZE.menu} />}
            onClick={props.onRemoveFromPerson}
          >
            {t("selectionactions.removefromperson")}
          </Menu.Item>
        </DisabledReason>
      )}
    </>
  );
}
