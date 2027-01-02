import { ActivityIndicator, FlatList, Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { VaultNameEntry } from "@librephotos/api-client";
import { Icon } from "@/components/Icon";
import { formatBytes, formatShortDate } from "@/lib/format";
import { useTheme } from "@/theme";

type Props = {
  names: VaultNameEntry[];
  debouncedQuery: string;
  pullingId: number | null;
  onPullItem: (itemId: number) => void;
};

/**
 * Optional pure-text name lookup list for the private vault with on-demand pull.
 */
export function VaultNameList({ names, debouncedQuery, pullingId, onPullItem }: Props) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();

  return (
    <FlatList
      key="names"
      testID="vault-name-list"
      data={names}
      keyExtractor={(item) => String(item.id)}
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32, gap: 8 }}
      ListEmptyComponent={
        <View testID="vault-name-empty" style={{ paddingVertical: 36, alignItems: "center" }}>
          <Text style={{ color: theme.muted, fontSize: 14 }}>
            {debouncedQuery ? t("vault.noMatch") : t("vault.emptyNames")}
          </Text>
        </View>
      }
      renderItem={({ item }) => {
        const isPulling = pullingId === item.id;
        const meta = [
          item.media_type === "video" ? t("vault.video") : t("vault.photo"),
          formatBytes(item.size),
          formatShortDate(item.created_at, { locale: i18n.language }),
        ]
          .filter(Boolean)
          .join(" · ");

        return (
          <Pressable
            testID={`vault-name-row-${item.id}`}
            disabled={pullingId !== null}
            onPress={() => onPullItem(item.id)}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 12,
              paddingHorizontal: 14,
              paddingVertical: 12,
              borderRadius: 14,
              backgroundColor: theme.card,
            }}
          >
            <Icon
              name={item.media_type === "video" ? "video" : "photo"}
              size={20}
              color={theme.brand}
            />
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ color: theme.text, fontSize: 15, fontWeight: "600" }}>
                {item.name}
              </Text>
              <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 12, marginTop: 2 }}>
                {meta}
              </Text>
            </View>
            {isPulling ? (
              <ActivityIndicator size="small" color={theme.brand} />
            ) : (
              <Text style={{ color: theme.brand, fontSize: 13, fontWeight: "600" }}>
                {t("vault.pullView")}
              </Text>
            )}
          </Pressable>
        );
      }}
    />
  );
}
