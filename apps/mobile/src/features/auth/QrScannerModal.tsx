import { useEffect, useState } from "react";
import { Linking, Modal, Pressable, Text, View } from "react-native";
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from "expo-camera";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { useTheme } from "@/theme";
import { parsePairingQr } from "./qrPairing";

export function QrScannerModal({
  visible,
  onScanned,
  onClose,
}: {
  visible: boolean;
  onScanned: (serverUrl: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [permission, requestPermission] = useCameraPermissions();
  const [scanError, setScanError] = useState<string | null>(null);
  const [handled, setHandled] = useState(false);

  useEffect(() => {
    if (!visible) {
      setScanError(null);
      setHandled(false);
      return;
    }
    if (!permission?.granted && permission?.canAskAgain !== false) {
      void requestPermission();
    }
  }, [visible, permission?.granted, permission?.canAskAgain, requestPermission]);

  const handleBarcode = (result: BarcodeScanningResult) => {
    if (handled) return;
    const parsed = parsePairingQr(result.data ?? "");
    if (!parsed.ok) {
      const key =
        parsed.reason === "privatePort"
          ? "login.qrPrivatePortRejected"
          : parsed.reason === "credentials"
            ? "login.qrCredentialsRejected"
            : "login.qrInvalid";
      setScanError(t(key));
      return;
    }
    setHandled(true);
    setScanError(null);
    onScanned(parsed.serverUrl);
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.background, padding: 20, gap: 14 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Text testID="qr-modal-title" style={{ color: theme.text, fontSize: 18, fontWeight: "700" }}>
            {t("login.qrTitle")}
          </Text>
          <Pressable testID="qr-modal-close" onPress={onClose} hitSlop={8}>
            <Text style={{ color: theme.brand, fontSize: 15, fontWeight: "600" }}>{t("common.close")}</Text>
          </Pressable>
        </View>

        <Text style={{ color: theme.muted, fontSize: 13 }}>{t("login.qrHint")}</Text>

        {!permission?.granted ? (
          <View
            testID="qr-permission-denied"
            style={{
              flex: 1,
              justifyContent: "center",
              alignItems: "center",
              gap: 14,
              backgroundColor: theme.card,
              borderRadius: 12,
              padding: 24,
            }}
          >
            <Text style={{ color: theme.text, fontSize: 15, textAlign: "center" }}>
              {t("login.qrPermissionDenied")}
            </Text>
            <View style={{ flexDirection: "row", gap: 12 }}>
              <Pressable
                testID="qr-open-settings"
                onPress={() => void Linking.openSettings()}
                style={{
                  backgroundColor: theme.brand,
                  paddingHorizontal: 16,
                  paddingVertical: 10,
                  borderRadius: 8,
                }}
              >
                <Text style={{ color: "#fff", fontWeight: "600" }}>{t("login.qrOpenSettings")}</Text>
              </Pressable>
              <Pressable
                testID="qr-manual-fallback"
                onPress={onClose}
                style={{
                  borderColor: theme.border,
                  borderWidth: 1,
                  paddingHorizontal: 16,
                  paddingVertical: 10,
                  borderRadius: 8,
                }}
              >
                <Text style={{ color: theme.text, fontWeight: "600" }}>{t("login.qrManualFallback")}</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={{ flex: 1, borderRadius: 12, overflow: "hidden", backgroundColor: "#000" }}>
            <CameraView
              testID="qr-camera-view"
              style={{ flex: 1 }}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
              onBarcodeScanned={handleBarcode}
            />
          </View>
        )}

        {scanError ? (
          <Text testID="qr-scan-error" style={{ color: theme.danger, fontSize: 13, textAlign: "center" }}>
            {scanError}
          </Text>
        ) : null}
      </SafeAreaView>
    </Modal>
  );
}
