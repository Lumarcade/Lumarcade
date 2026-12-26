import { endpoints, type DeepDiagnosticsJob } from "@librephotos/api-client";
import { apiClient } from "../../api";

export type { DeepDiagnosticsJob };

export const fetchDiagnostics = (quick = false) => endpoints.fetchDiagnostics(apiClient, quick);

export const exportDiagnostics = () => endpoints.exportDiagnostics(apiClient);

export const fetchDiagnosticsState = () => endpoints.fetchDiagnosticsState(apiClient);

export const startDeepDiagnostics = () => endpoints.startDeepDiagnostics(apiClient);

export const fetchDeepDiagnosticsStatus = (jobId: string) => endpoints.fetchDeepDiagnosticsStatus(apiClient, jobId);

export const cancelDeepDiagnostics = (jobId: string) => endpoints.cancelDeepDiagnostics(apiClient, jobId);
