import { wdyrReady } from "./wdyr";
import "@mantine/core/styles.css";
// The app's own colour variables (scrims, shadows and a few deliberate accents).
import "./theme/colors.css";
import "@librephotos/photo-editor/font/interfaceFont.css";
import { ApiClientProvider } from "@librephotos/api-client";
import { QueryClientProvider } from "@tanstack/react-query";
// css
import { createRoot } from "react-dom/client";
import { apiClient, queryClient } from "./api_client/api";
import { takeWindowAddress } from "./api_client/ownWindow";
import { followOtherTabs } from "./api_client/session";
import { App } from "./App";
import { markBootMounted, setBootStage, waitForBootReady } from "./boot";
import { RootErrorBoundary } from "./components/common/RootErrorBoundary";
import { askBeforeLeavingWhileUploading, clearAtSessionBoundary } from "./components/upload/uploadQueueStore";
import { i18nReady } from "./i18n";
import { installErrorReporting } from "./service/errorReporting/reportBrowserError";
import { installNewBuildReload } from "./service/newBuildReload";

setBootStage("module_loaded");
const container = document.getElementById("root");
if (!container) {
  throw new Error("index.html has no #root element to render into");
}
takeWindowAddress();
// Uncaught errors go to the server's saved error reports (#2938), which sends nothing on its own.
installErrorReporting();
installNewBuildReload();
askBeforeLeavingWhileUploading();
clearAtSessionBoundary();
followOtherTabs();
const root = createRoot(container);
setBootStage("waiting_i18n");
void waitForBootReady(wdyrReady, i18nReady).then(({ i18nTimedOut }) => {
  setBootStage(i18nTimedOut ? "rendering_i18n_timeout" : "rendering");
  root.render(
    <RootErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ApiClientProvider client={apiClient}>
          <App />
        </ApiClientProvider>
      </QueryClientProvider>
    </RootErrorBoundary>
  );
  markBootMounted();
});
