import { useEffect, useRef, useState } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import { usePathname } from "expo-router";
import { useTranslation } from "react-i18next";
import { endpoints, type ApiClient } from "@librephotos/api-client";
import { Icon } from "@/components/Icon";
import {
  consumeVaultSessionForLock,
  hasActiveVaultSession,
  registerPrivacyShield,
  subscribeVaultSession,
} from "@/features/vault/vaultSession";
import { privateDoorApiClient } from "@/lib/apiClient";

/**
 * Top-level privacy shield covering both `inactive` (task switcher preview /
 * control center pull-down) and `background` states whenever the user is on a
 * vault route or holds an active in-memory vault session.
 *
 * Entering `background` immediately locks the vault session and clears the
 * in-memory image cache so nothing private lingers in RAM or snapshots.
 */
export function VaultPrivacyShield({
  privateClient = privateDoorApiClient,
}: {
  privateClient?: ApiClient;
} = {}) {
  const { t } = useTranslation();
  const pathname = usePathname();
  const isVaultRoute = pathname.startsWith("/vault");
  const [hasSession, setHasSession] = useState(() => hasActiveVaultSession());
  const protectedActive = isVaultRoute || hasSession;
  const protectedRef = useRef(protectedActive);
  protectedRef.current = protectedActive;

  const [shieldVisible, setShieldVisible] = useState(
    () => protectedActive && AppState.currentState !== "active"
  );

  useEffect(() => registerPrivacyShield(), []);

  useEffect(() => {
    setHasSession(hasActiveVaultSession());
    return subscribeVaultSession(() => {
      setHasSession(hasActiveVaultSession());
    });
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      const shouldProtect = protectedRef.current || hasActiveVaultSession();
      if (nextState === "inactive" || nextState === "background") {
        if (shouldProtect) {
          setShieldVisible(true);
        }
        if (nextState === "background") {
          const active = consumeVaultSessionForLock("background");
          if (active) {
            void Image.clearMemoryCache?.().catch(() => undefined);
            void endpoints.lockVault(privateClient, active.token).catch(() => undefined);
          } else if (protectedRef.current) {
            void Image.clearMemoryCache?.().catch(() => undefined);
          }
        }
      } else if (nextState === "active") {
        setShieldVisible(false);
      }
    });
    return () => sub?.remove?.();
  }, [privateClient]);

  if (!shieldVisible) return null;

  return (
    <View
      testID="vault-privacy-shield"
      accessibilityViewIsModal
      importantForAccessibility="yes"
      style={[
        StyleSheet.absoluteFill,
        {
          backgroundColor: "#0b0f17",
          zIndex: 9999,
          elevation: 9999,
          alignItems: "center",
          justifyContent: "center",
          paddingHorizontal: 32,
          gap: 14,
        },
      ]}
    >
      <Icon name="shield" size={44} color="#ffffff" />
      <Text style={{ color: "#ffffff", fontSize: 18, fontWeight: "700", textAlign: "center" }}>
        {t("vault.privacyShieldTitle")}
      </Text>
      <Text style={{ color: "rgba(255,255,255,0.72)", fontSize: 14, textAlign: "center" }}>
        {t("vault.privacyShieldSubtitle")}
      </Text>
    </View>
  );
}
