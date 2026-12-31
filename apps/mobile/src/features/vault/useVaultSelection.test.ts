import { act, renderHook } from "@testing-library/react-native";
import { useVaultSelection } from "@/features/vault/useVaultSelection";

describe("useVaultSelection", () => {
  it("supports enter, toggle, toggleMany, selectAll, prune, and clear in memory", () => {
    const { result } = renderHook(() => useVaultSelection());

    expect(result.current.active).toBe(false);
    expect(result.current.count).toBe(0);

    // enter adds once without duplicating
    act(() => result.current.enter(10));
    act(() => result.current.enter(10));
    expect(result.current.active).toBe(true);
    expect(result.current.selectedIds).toEqual([10]);
    expect(result.current.isSelected("10")).toBe(true);
    expect(result.current.isSelected("11")).toBe(false);

    // toggle adds and removes
    act(() => result.current.toggle(11));
    expect(result.current.count).toBe(2);
    act(() => result.current.toggle(10));
    expect(result.current.selectedIds).toEqual([11]);

    // toggleMany selects all missing ids, then deselects all when already selected
    act(() => result.current.toggleMany([11, 12, 13]));
    expect(result.current.selectedIds.sort((a, b) => a - b)).toEqual([11, 12, 13]);
    act(() => result.current.toggleMany([11, 12, 13]));
    expect(result.current.active).toBe(false);

    // selectAll replaces selection and prune drops vanished ids
    act(() => result.current.selectAll([1, 2, 3]));
    expect(result.current.count).toBe(3);
    act(() => result.current.prune(new Set([2, 99])));
    expect(result.current.selectedIds).toEqual([2]);

    // clear empties selection
    act(() => result.current.clear());
    expect(result.current.active).toBe(false);
    expect(result.current.count).toBe(0);
  });
});
