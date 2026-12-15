import { endpoints } from "@librephotos/api-client";
import { apiClient } from "../../api";

export const fetchDiagnostics = () => endpoints.fetchDiagnostics(apiClient);

export const exportDiagnostics = () => endpoints.exportDiagnostics(apiClient);
