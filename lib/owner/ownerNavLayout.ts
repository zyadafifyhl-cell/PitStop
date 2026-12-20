import { useWindowDimensions } from 'react-native';

export const OWNER_DESKTOP_NAV_BREAKPOINT = 768;
export const OWNER_SIDEBAR_WIDTH = 92;

export function useOwnerNavLayout() {
  const { width } = useWindowDimensions();
  const desktop = width >= OWNER_DESKTOP_NAV_BREAKPOINT;
  return {
    desktop,
    sidebarWidth: desktop ? OWNER_SIDEBAR_WIDTH : 0,
    contentPad: desktop ? OWNER_SIDEBAR_WIDTH + 16 : 0,
  };
}
