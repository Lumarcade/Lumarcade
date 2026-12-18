import { Navigate } from "@tanstack/react-router";
import React from "react";
import { useGetSettingsQuery } from "../../api_client/settings/hooks";
import { readOpenKey } from "../../util/storage";

/**
 * The server's address for a visitor who is not signed in: the public gallery when the admin opened
 * it to everyone (#434), otherwise the login page without waiting for the settings request.
 */
export function LoggedOutHome({ redirect }: Readonly<{ redirect: string }>) {
  const { data: settings } = useGetSettingsQuery();
  if (readOpenKey() !== null) return <Navigate to="/login" search={{ redirect }} replace />;
  if (settings?.public_gallery === "everyone") return <Navigate to="/public" replace />;
  return <Navigate to="/login" search={{ redirect }} replace />;
}
