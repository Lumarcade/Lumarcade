import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { VaultStatus } from "@librephotos/api-client";
import { VaultGesturePad } from "@/features/vault/VaultGesturePad";
import type { UnlockMethod } from "@/features/vault/useVaultSessionController";
import { useTheme } from "@/theme";

type Props = {
  status: VaultStatus | null;
  statusLoading: boolean;
  hasPassphrase: boolean;
  showGestureOption: boolean;
  unlockMode: UnlockMethod;
  passphrase: string;
  unlocking: boolean;
  noticeMessage: string | null;
  errorMessage: string | null;
  onChangeUnlockMode: (mode: UnlockMethod) => void;
  onChangePassphrase: (value: string) => void;
  onSubmitPassphrase: () => void;
  onCompleteGesture: (pattern: number[]) => void;
  onGestureTooShort: () => void;
  onOpenInBrowser: () => void;
  onRetryStatus: () => void;
};

/**
 * Locked vault surface: shows no-passphrase setup guidance, passphrase/gesture
 * unlock controls, and the explicit :8000 -> :8001 browser access hint.
 */
export function VaultLockView({
  status,
  statusLoading,
  hasPassphrase,
  showGestureOption,
  unlockMode,
  passphrase,
  unlocking,
  noticeMessage,
  errorMessage,
  onChangeUnlockMode,
  onChangePassphrase,
  onSubmitPassphrase,
  onCompleteGesture,
  onGestureTooShort,
  onOpenInBrowser,
  onRetryStatus,
}: Props) {
  const { t } = useTranslation();
  const theme = useTheme();

  return (
    <ScrollView
      contentContainerStyle={{ padding: 20, gap: 16 }}
      keyboardShouldPersistTaps="handled"
    >
      {noticeMessage ? (
        <View
          testID="vault-notice-banner"
          style={{
            padding: 12,
            borderRadius: 12,
            backgroundColor: theme.card,
            borderWidth: 1,
            borderColor: theme.border,
          }}
        >
          <Text style={{ color: theme.warning, fontSize: 13 }}>{noticeMessage}</Text>
        </View>
      ) : null}

      {errorMessage ? (
        <View
          testID="vault-error-banner"
          style={{
            padding: 12,
            borderRadius: 12,
            backgroundColor: theme.card,
            borderWidth: 1,
            borderColor: theme.danger,
          }}
        >
          <Text style={{ color: theme.danger, fontSize: 13 }}>{errorMessage}</Text>
        </View>
      ) : null}

      {statusLoading && status === null ? (
        <View style={{ paddingVertical: 32, alignItems: "center" }}>
          <ActivityIndicator color={theme.brand} />
        </View>
      ) : !hasPassphrase ? (
        <View
          testID="vault-no-passphrase"
          style={{
            backgroundColor: theme.card,
            borderRadius: 16,
            padding: 18,
            gap: 12,
          }}
        >
          <Text style={{ color: theme.text, fontSize: 14, lineHeight: 20 }}>
            {t("vault.noPassphraseHint")}
          </Text>
          <Text
            testID="vault-browser-login-hint"
            style={{ color: theme.muted, fontSize: 12, lineHeight: 18 }}
          >
            {t("vault.browserLoginHint")}
          </Text>
          <Pressable
            testID="vault-open-browser"
            onPress={onOpenInBrowser}
            style={{
              backgroundColor: theme.brand,
              borderRadius: 12,
              paddingVertical: 12,
              alignItems: "center",
            }}
          >
            <Text style={{ color: "#ffffff", fontWeight: "700", fontSize: 15 }}>
              {t("vault.openInBrowser")}
            </Text>
          </Pressable>
          <Pressable
            testID="vault-retry-status"
            onPress={onRetryStatus}
            style={{
              borderRadius: 12,
              paddingVertical: 10,
              alignItems: "center",
              borderWidth: 1,
              borderColor: theme.border,
            }}
          >
            <Text style={{ color: theme.text, fontWeight: "600", fontSize: 14 }}>
              {t("vault.retryStatus")}
            </Text>
          </Pressable>
        </View>
      ) : (
        <View
          style={{
            backgroundColor: theme.card,
            borderRadius: 16,
            padding: 18,
            gap: 16,
          }}
        >
          {showGestureOption ? (
            <View
              style={{
                flexDirection: "row",
                backgroundColor: theme.background,
                borderRadius: 12,
                padding: 4,
                gap: 4,
              }}
            >
              <Pressable
                testID="vault-mode-gesture"
                onPress={() => onChangeUnlockMode("gesture")}
                style={{
                  flex: 1,
                  paddingVertical: 8,
                  borderRadius: 9,
                  alignItems: "center",
                  backgroundColor: unlockMode === "gesture" ? theme.brand : "transparent",
                }}
              >
                <Text
                  style={{
                    color: unlockMode === "gesture" ? "#ffffff" : theme.muted,
                    fontWeight: "600",
                    fontSize: 13,
                  }}
                >
                  {t("vault.unlockByGesture")}
                </Text>
              </Pressable>
              <Pressable
                testID="vault-mode-passphrase"
                onPress={() => onChangeUnlockMode("passphrase")}
                style={{
                  flex: 1,
                  paddingVertical: 8,
                  borderRadius: 9,
                  alignItems: "center",
                  backgroundColor: unlockMode === "passphrase" ? theme.brand : "transparent",
                }}
              >
                <Text
                  style={{
                    color: unlockMode === "passphrase" ? "#ffffff" : theme.muted,
                    fontWeight: "600",
                    fontSize: 13,
                  }}
                >
                  {t("vault.unlockByPassphrase")}
                </Text>
              </Pressable>
            </View>
          ) : null}

          {showGestureOption && unlockMode === "gesture" ? (
            <VaultGesturePad
              disabled={unlocking}
              onComplete={onCompleteGesture}
              onTooShort={onGestureTooShort}
            />
          ) : (
            <View style={{ gap: 12 }}>
              <Text style={{ color: theme.muted, fontSize: 13 }}>{t("vault.passphraseLabel")}</Text>
              <TextInput
                testID="vault-passphrase-input"
                value={passphrase}
                onChangeText={onChangePassphrase}
                placeholder={t("vault.passphrasePlaceholder")}
                placeholderTextColor={theme.muted}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={onSubmitPassphrase}
                style={{
                  borderWidth: 1,
                  borderColor: theme.border,
                  backgroundColor: theme.background,
                  color: theme.text,
                  borderRadius: 12,
                  paddingHorizontal: 14,
                  paddingVertical: 12,
                  fontSize: 16,
                }}
              />
              <Pressable
                testID="vault-unlock-submit"
                disabled={unlocking || passphrase.length === 0}
                onPress={onSubmitPassphrase}
                style={{
                  backgroundColor: theme.brand,
                  opacity: unlocking || passphrase.length === 0 ? 0.55 : 1,
                  borderRadius: 12,
                  paddingVertical: 13,
                  alignItems: "center",
                }}
              >
                <Text style={{ color: "#ffffff", fontWeight: "700", fontSize: 15 }}>
                  {unlocking ? t("vault.unlocking") : t("vault.unlock")}
                </Text>
              </Pressable>
            </View>
          )}

          <Text style={{ color: theme.muted, fontSize: 12, lineHeight: 18 }}>
            {t("vault.autoLockNote")}
          </Text>

          <Text
            testID="vault-browser-login-hint"
            style={{ color: theme.muted, fontSize: 12, lineHeight: 18 }}
          >
            {t("vault.browserLoginHint")}
          </Text>

          <Pressable
            testID="vault-open-browser"
            onPress={onOpenInBrowser}
            style={{ alignSelf: "center", paddingVertical: 6 }}
          >
            <Text style={{ color: theme.brand, fontSize: 13, fontWeight: "600" }}>
              {t("vault.openInBrowser")}
            </Text>
          </Pressable>
        </View>
      )}
    </ScrollView>
  );
}
