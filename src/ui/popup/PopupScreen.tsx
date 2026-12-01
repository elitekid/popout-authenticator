import { memo } from 'preact/compat';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { onPolicyChanged, readPolicy } from '../../store/policy';
import { matchRoute, sections, visibleSubs, type SectionId, type SubId } from '../manage/sections';
import { HistoryPanel } from '../manage/accounts/HistoryPanel';
import { AccountsSection } from '../manage/accounts/AccountsSection';
import { AddSection } from '../manage/add/AddSection';
import { ScreenContext } from '../shared/screen-context';
import { useT } from '../shared/use-t';

export type PopupRoute = { section: SectionId; sub?: SubId; editId?: string; historyId?: string; tab?: 'manual' | 'links' | 'qr' };


type Props = {
  route: PopupRoute;
  toolbarPopup: boolean;
  active?: boolean;
  animate?: boolean;
  onNavigate: (route: PopupRoute) => void;
  onBack: () => void;
};

// 팝업 설정 목록: 묶음 제목 아래 하위 칸을 나열하고, 누르면 그 하위 화면을 연다(400px 폭이라 탭 대신 목록).
const LIST_ORDER: SectionId[] = ['accounts', 'backup', 'security', 'settings'];

function Screen({ route, toolbarPopup, active = true, animate = true, onNavigate, onBack }: Props) {
  const t = useT();
  const lastFocus = useRef<HTMLElement | null>(null);
  const wasActive = useRef(active);
  useLayoutEffect(() => {
    if (active && !wasActive.current && lastFocus.current?.isConnected) {
      lastFocus.current.focus({ preventScroll: true });
    }
    wasActive.current = active;
  }, [active]);
  // 관리자가 백업을 껐으면 설정 목록에서 백업 하위 칸을 줄인다(직접 열어도 영역이 안내 문구로 막는다).
  const [noBackup, setNoBackup] = useState(false);
  useEffect(() => {
    let alive = true;
    const refresh = () => void readPolicy().then((p) => alive && setNoBackup(p.disableBackup));
    refresh();
    const off = onPolicyChanged(refresh);
    return () => { alive = false; off(); };
  }, []);
  // 복구 코드를 보이는 동안(RecoveryStep 이 알린다)은 뒤로·화면 안 링크로 떠나지 못하게 한다.
  const navLock = useRef(false);
  useEffect(() => {
    const onLock = (e: Event) => { navLock.current = (e as CustomEvent<boolean>).detail === true; };
    window.addEventListener('manage-nav-lock', onLock);
    return () => window.removeEventListener('manage-nav-lock', onLock);
  }, []);
  const back = () => { if (!navLock.current) onBack(); };
  const go = (next: PopupRoute) => { if (!navLock.current) onNavigate(next); };
  const section = sections.find((s) => s.id === route.section);
  const isList = route.section === 'settings' && !route.sub;
  const sub = section?.subs?.find((s) => s.id === route.sub) ?? (section && !isList ? visibleSubs(section, noBackup)[0] : undefined);
  const Body = sub?.component ?? section?.component;
  const title = t(route.historyId ? 'history.title' : route.editId ? 'popup.edit.open'
    : isList ? 'section.settings' : sub?.titleKey ?? section?.titleKey ?? 'section.settings');
  return (
    <ScreenContext.Provider value={{ toolbarPopup, navigate: (section, sub) => go({ section, sub }) }}>
      <div class="popup-screen" data-role="popup-screen" data-screen={route.section} data-sub={sub?.id}
        hidden={!active} data-enter={active && animate ? 'true' : undefined}
        onFocusCapture={(event) => { lastFocus.current = event.target as HTMLElement; }}>
        <div class="screen-head">
          <button type="button" data-role="screen-back" onClick={back} aria-label={t('popup.back')}>‹ {t('popup.back')}</button>
          <h1>{title}</h1>
        </div>
        <div class="screen-body manage-main" onClick={(event) => {
          const href = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#"]')?.getAttribute('href');
          const next = href ? matchRoute(href) : null;
          if (!next) return;
          event.preventDefault();
          go(next);
        }}>
          {isList ? (
            <div class="screen-links">
              {LIST_ORDER.map((id) => {
                const group = sections.find((s) => s.id === id);
                if (!group) return null;
                return (
                  <div class="screen-group" key={id} data-role={`screen-group-${id}`}>
                    <h2>{t(group.titleKey)}</h2>
                    {visibleSubs(group, noBackup).map((s) => (
                      <button type="button" key={s.id} data-role={`screen-${id}-${s.id}`} onClick={() => onNavigate({ section: id, sub: s.id })}>
                        <span>{t(s.titleKey)}</span>
                      </button>
                    ))}
                  </div>
                );
              })}
            </div>
          ) : route.section === 'accounts' && route.historyId ? <HistoryPanel accountId={route.historyId} />
            : route.section === 'accounts' && sub?.id !== 'trash' ? <AccountsSection initialEditId={route.editId} onDone={route.editId ? onBack : undefined} onEdit={(editId) => onNavigate({ section: 'accounts', editId })} onHistory={(historyId) => onNavigate({ section: 'accounts', historyId })} />
            : route.section === 'add' ? <AddSection initialTab={route.tab} onDone={() => {
              if (new URLSearchParams(location.search).get('compact') === '1') window.close();
              else onBack();
            }} />
            : Body ? <Body /> : null}
        </div>
      </div>
    </ScreenContext.Provider>
  );
}

export const PopupScreen = memo(Screen);
export default PopupScreen;
