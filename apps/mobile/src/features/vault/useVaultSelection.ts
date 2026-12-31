import { useCallback, useMemo, useState } from "react";

export type VaultSelectionState = {
  active: boolean;
  count: number;
  selectedIds: number[];
  isSelected: (key: string) => boolean;
  enter: (id: number) => void;
  toggle: (id: number) => void;
  toggleMany: (ids: readonly number[]) => void;
  selectAll: (ids: readonly number[]) => void;
  clear: () => void;
  prune: (validIds: ReadonlySet<number>) => void;
};

/**
 * Pure in-memory multi-select state for port 8001 private space.
 * Never persists selection ids to SQLite or disk storage.
 */
export function useVaultSelection(): VaultSelectionState {
  const [selected, setSelected] = useState<Set<number>>(() => new Set());

  const enter = useCallback((id: number) => {
    setSelected((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const toggle = useCallback((id: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleMany = useCallback((ids: readonly number[]) => {
    if (ids.length === 0) return;
    setSelected((prev) => {
      const allSelected = ids.every((id) => prev.has(id));
      const next = new Set(prev);
      if (allSelected) {
        for (const id of ids) next.delete(id);
      } else {
        for (const id of ids) next.add(id);
      }
      return next;
    });
  }, []);

  const selectAll = useCallback((ids: readonly number[]) => {
    setSelected(new Set(ids));
  }, []);

  const clear = useCallback(() => {
    setSelected((prev) => (prev.size === 0 ? prev : new Set()));
  }, []);

  const prune = useCallback((validIds: ReadonlySet<number>) => {
    setSelected((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<number>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, []);

  const isSelected = useCallback(
    (key: string) => {
      const id = Number(key);
      return Number.isFinite(id) && selected.has(id);
    },
    [selected]
  );

  const selectedIds = useMemo(() => [...selected], [selected]);

  return {
    active: selected.size > 0,
    count: selected.size,
    selectedIds,
    isSelected,
    enter,
    toggle,
    toggleMany,
    selectAll,
    clear,
    prune,
  };
}
