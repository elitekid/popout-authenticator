import type { PopupRoute } from './PopupScreen';

// 이미 쌓인 같은 화면으로 가면 새로 쌓지 않고 그 화면까지 되돌린다(링크를 오가며 숨은 화면·구독이 쌓이지 않게).
export function pushRoute(stack: PopupRoute[], next: PopupRoute): PopupRoute[] {
  const at = stack.findIndex((r) => r.section === next.section && r.sub === next.sub && r.editId === next.editId
    && r.historyId === next.historyId && r.tab === next.tab);
  return at === -1 ? [...stack, next] : at === stack.length - 1 ? stack : stack.slice(0, at + 1);
}
