export const HOME_TAB = "(home)";

export function backGoesHome(focusedTab: string, stackIndex: number) {
  return focusedTab !== HOME_TAB && stackIndex === 0;
}

export type NavState = { key?: string; type?: string; index?: number; routes: Array<{ name: string; state?: NavState }> };

export function findFocusedTabs(state: NavState): NavState | null {
  if (state.type === "tab") return state;
  const focused = state.routes[state.index ?? 0];
  return focused?.state ? findFocusedTabs(focused.state) : null;
}
