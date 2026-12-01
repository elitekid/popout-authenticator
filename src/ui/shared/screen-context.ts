import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import type { SectionId, SubId } from '../manage/sections';

// 툴바 팝업에서 포커스를 가져가는 작업만 작은 창으로 이어 간다.
export const ScreenContext = createContext<{
  toolbarPopup: boolean;
  navigate?: (section: SectionId, sub?: SubId) => void;
}>({ toolbarPopup: false });

export const useScreenContext = () => useContext(ScreenContext);

// route 는 'backup/import' 처럼 영역/하위 칸으로 쓴다.
export async function openTaskWindow(route: SectionId | `${SectionId}/${SubId}`, params: Record<string, string> = {}): Promise<void> {
  const query = new URLSearchParams({ compact: '1', ...params });
  // 창 하나 유지·재사용은 bg 가 맡는다(open-mode.ts).
  const reply = await chrome.runtime.sendMessage({
    type: 'open-task-window',
    url: chrome.runtime.getURL(`manage.html?${query}#${route}`),
  });
  if (!reply?.ok) throw new Error('open-task-window failed');
}
