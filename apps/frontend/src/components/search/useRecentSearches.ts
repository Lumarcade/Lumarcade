import { useAccessToken } from "../../api_client/auth";
import { useRecentSearches as useAccountRecentSearches } from "../../hooks/useRecentSearches";

export { RECENT_SEARCHES_LIMIT as MAX_RECENT_SEARCHES } from "../../util/recentSearches";

export function useRecentSearches() {
  const { data: auth } = useAccessToken();
  const { searches, record, forget, clear } = useAccountRecentSearches(auth?.access?.user_id.toString());
  return { searches, remember: record, forget, clear };
}
