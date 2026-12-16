import { endpoints } from "@librephotos/api-client";
import { apiClient } from "../../api";

export const fetchDiagnostics = (quick = false) => endpoints.fetchDiagnostics(apiClient, quick);

export const exportDiagnostics = () => endpoints.exportDiagnostics(apiClient);
