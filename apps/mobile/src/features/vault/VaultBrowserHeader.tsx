import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { VaultAlbum } from "@librephotos/api-client";
import { Icon } from "@/components/Icon";
import type {
  BrowseMode,
  MediaFilter,
  VaultScope,
} from "@/features/vault/useVaultBrowserData";
import { useTheme } from "@/theme";

type Props = {
  scope: VaultScope;
  albums: VaultAlbum[];
  mediaFilter: MediaFilter;
  browseMode: BrowseMode;
  inTrash: boolean;
  useItemSource: boolean;
  noticeMessage: string | null;
  errorMessage: string | null;
  canRetryLoad: boolean;
  searchInput: string;
  displayCount: number;
  onSelectScope: (scope: VaultScope) => void;
  onSelectMediaFilter: (filter: MediaFilter) => void;
  onSelectBrowseMode: (mode: BrowseMode) => void;
  onOpenReels: () => void;
  onRetryLoad: () => void;
  onChangeSearchInput: (value: string) => void;
};

/**
 * Unlocked vault browser header controls: scope chips (All / Albums / Trash),
 * media filter pills, Reels trigger, Timeline/Names mode toggle, banners,
 * search input, and live item count.
 */
export function VaultBrowserHeader({
  scope,
  albums,
  mediaFilter,
  browseMode,
  inTrash,
  useItemSource,
  noticeMessage,
  errorMessage,
  canRetryLoad,
  searchInput,
  displayCount,
  onSelectScope,
  onSelectMediaFilter,
  onSelectBrowseMode,
  onOpenReels,
  onRetryLoad,
  onChangeSearchInput,
}: Props) {
  const { t } = useTranslation();
  const theme = useTheme();

  return (
    <View style={{ paddingHorizontal: 16, paddingTop: 6, paddingBottom: 10, gap: 10 }}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8, paddingVertical: 2 }}
      >
        <Pressable
          testID="vault-scope-all"
          onPress={() => onSelectScope("all")}
          style={{
            paddingHorizontal: 12,
            paddingVertical: 6,
            borderRadius: 999,
            backgroundColor: scope === "all" ? theme.brand : theme.card,
          }}
        >
          <Text
            style={{
              color: scope === "all" ? "#ffffff" : theme.text,
              fontSize: 13,
              fontWeight: "600",
            }}
          >
            {t("vault.scopeAll")}
          </Text>
        </Pressable>
        {albums.map((album) => {
          const active = scope === album.id;
          return (
            <Pressable
              key={album.id}
              testID={`vault-scope-album-${album.id}`}
              onPress={() => onSelectScope(album.id)}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 999,
                backgroundColor: active ? theme.brand : theme.card,
              }}
            >
              <Text
                style={{
                  color: active ? "#ffffff" : theme.text,
                  fontSize: 13,
                  fontWeight: "600",
                }}
              >
                {`${album.title} (${album.item_count})`}
              </Text>
            </Pressable>
          );
        })}
        <Pressable
          testID="vault-scope-trash"
          onPress={() => onSelectScope("trash")}
          style={{
            paddingHorizontal: 12,
            paddingVertical: 6,
            borderRadius: 999,
            backgroundColor: scope === "trash" ? theme.danger : theme.card,
          }}
        >
          <Text
            style={{
              color: scope === "trash" ? "#ffffff" : theme.text,
              fontSize: 13,
              fontWeight: "600",
            }}
          >
            {t("vault.scopeTrash")}
          </Text>
        </Pressable>
      </ScrollView>

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {(
            [
              { key: "all", testID: "vault-filter-all", label: t("vault.filterAll") },
              { key: "photo", testID: "vault-filter-photo", label: t("vault.filterPhotos") },
              { key: "video", testID: "vault-filter-video", label: t("vault.filterVideos") },
            ] as const
          ).map((opt) => {
            const active = mediaFilter === opt.key;
            return (
              <Pressable
                key={opt.key}
                testID={opt.testID}
                onPress={() => onSelectMediaFilter(opt.key)}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 10,
                  backgroundColor: active ? theme.brand : theme.card,
                }}
              >
                <Text
                  style={{
                    color: active ? "#ffffff" : theme.muted,
                    fontSize: 12,
                    fontWeight: "600",
                  }}
                >
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {!inTrash ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Pressable
              testID="vault-reels-button"
              accessibilityRole="button"
              onPress={onOpenReels}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 10,
                backgroundColor: theme.brand,
              }}
            >
              <Icon name="play" size={14} color="#ffffff" />
              <Text style={{ color: "#ffffff", fontSize: 12, fontWeight: "600" }}>
                {t("vault.reelsButton")}
              </Text>
            </Pressable>
            <View
              style={{
                flexDirection: "row",
                backgroundColor: theme.card,
                borderRadius: 10,
                padding: 3,
                gap: 3,
              }}
            >
              <Pressable
                testID="vault-mode-timeline"
                onPress={() => onSelectBrowseMode("timeline")}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 8,
                  backgroundColor: browseMode === "timeline" ? theme.brand : "transparent",
                }}
              >
                <Text
                  style={{
                    color: browseMode === "timeline" ? "#ffffff" : theme.muted,
                    fontSize: 12,
                    fontWeight: "600",
                  }}
                >
                  {t("vault.modeTimeline")}
                </Text>
              </Pressable>
              <Pressable
                testID="vault-mode-names"
                onPress={() => onSelectBrowseMode("names")}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 8,
                  backgroundColor: browseMode === "names" ? theme.brand : "transparent",
                }}
              >
                <Text
                  style={{
                    color: browseMode === "names" ? "#ffffff" : theme.muted,
                    fontSize: 12,
                    fontWeight: "600",
                  }}
                >
                  {t("vault.modeNames")}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>

      <View
        style={{
          backgroundColor: theme.card,
          borderRadius: 12,
          paddingHorizontal: 12,
          paddingVertical: 10,
        }}
      >
        <Text style={{ color: theme.muted, fontSize: 12, lineHeight: 17 }}>
          {useItemSource ? t("vault.timelineHint") : t("vault.pulloutHint")}
        </Text>
      </View>

      {noticeMessage ? (
        <View
          testID="vault-notice-banner"
          style={{
            padding: 10,
            borderRadius: 10,
            backgroundColor: theme.card,
            borderWidth: 1,
            borderColor: theme.border,
          }}
        >
          <Text style={{ color: theme.brand, fontSize: 13 }}>{noticeMessage}</Text>
        </View>
      ) : null}

      {errorMessage ? (
        <View
          testID="vault-error-banner"
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            padding: 10,
            borderRadius: 10,
            backgroundColor: theme.card,
            borderWidth: 1,
            borderColor: theme.danger,
          }}
        >
          <Text style={{ flex: 1, color: theme.danger, fontSize: 13 }}>{errorMessage}</Text>
          {canRetryLoad ? (
            <Pressable
              testID="vault-retry-load"
              onPress={onRetryLoad}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 5,
                borderRadius: 8,
                backgroundColor: theme.background,
              }}
            >
              <Text style={{ color: theme.text, fontSize: 12, fontWeight: "600" }}>
                {t("vault.retry")}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          backgroundColor: theme.card,
          borderRadius: 12,
          paddingHorizontal: 12,
          borderWidth: 1,
          borderColor: theme.border,
        }}
      >
        <Icon name="search" size={18} color={theme.muted} />
        <TextInput
          testID="vault-name-search"
          value={searchInput}
          onChangeText={onChangeSearchInput}
          placeholder={t("vault.searchPlaceholder")}
          placeholderTextColor={theme.muted}
          autoCapitalize="none"
          autoCorrect={false}
          style={{
            flex: 1,
            color: theme.text,
            paddingVertical: 10,
            fontSize: 15,
          }}
        />
        {searchInput.length > 0 ? (
          <Pressable
            testID="vault-name-search-clear"
            onPress={() => onChangeSearchInput("")}
            hitSlop={8}
          >
            <Icon name="clear" size={18} color={theme.muted} />
          </Pressable>
        ) : null}
      </View>

      <Text testID="vault-name-count" style={{ color: theme.muted, fontSize: 12 }}>
        {t("vault.itemCount", { count: displayCount })}
      </Text>
    </View>
  );
}
