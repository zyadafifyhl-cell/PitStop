import { Platform } from 'react-native';

type ScrollTarget = {
  scrollTo?: (options: { y: number; animated: boolean }) => void;
  scrollToOffset?: (options: { offset: number; animated: boolean }) => void;
};

const targets = new Set<ScrollTarget>();

export function registerScrollTarget(target: ScrollTarget | null | undefined) {
  if (!target) return () => undefined;
  targets.add(target);
  return () => {
    targets.delete(target);
  };
}

function resetWebScroll() {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof document === 'undefined') return;
  window.scrollTo(0, 0);
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
  document.querySelectorAll('div').forEach((node) => {
    const element = node as HTMLElement;
    if (element.scrollTop) element.scrollTop = 0;
  });
}

export function scrollAppToTop() {
  resetWebScroll();
  targets.forEach((target) => {
    target.scrollTo?.({ y: 0, animated: false });
    target.scrollToOffset?.({ offset: 0, animated: false });
  });
}
