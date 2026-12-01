import { useEffect, useRef, useState } from 'preact/hooks';
import { useT } from '../shared/use-t';
import { parseRoute, routeHash, sections, visibleSubs, type Route } from './sections';
import { PopupScreen, type PopupRoute } from '../popup/PopupScreen';
import { pushRoute } from '../popup/route-stack';
import { loadSettings, onSettingsChanged } from '../../store/settings';
import { onPolicyChanged, readPolicy } from '../../store/policy';

// 주소를 읽고, 옛 주소(#lock 등)였으면 주소창도 새 위치로 바꾼다.
function routeFromHash(): Route {
  const params = new URLSearchParams(location.search);
  let route = parseRoute(location.hash);
  // 1.0.5 작업 창 주소(파일 가져오기 ?tab=file#add, 백업 대조 ?panel=compare#backup)는 가져오기·비교로.
  // 쓴 쿼리는 주소에서 빼서 다음 메뉴 이동이 다시 가져오기로 끌려가지 않게 한다.
  const oldFile = route.section === 'add' && params.get('tab') === 'file';
  let search = location.search;
  if (oldFile || (route.section === 'backup' && !route.sub && params.get('panel') === 'compare')) {
    params.delete(oldFile ? 'tab' : 'panel');
    search = params.toString() ? `?${params}` : '';
    route = { section: 'backup', sub: 'import' };
  }
  // 넓은 화면의 #settings 는 첫 하위 칸으로 적는다(작은 창은 설정 목록을 보인다).
  if (route.section === 'settings' && !route.sub && params.get('compact') !== '1') route = { section: 'settings', sub: 'display' };
  const raw = location.hash.replace(/^#/, '');
  if ((raw !== '' && route.sub && raw !== `${route.section}/${route.sub}`) || search !== location.search) {
    history.replaceState(null, '', location.pathname + search + routeHash(route));
  }
  return route;
}

function initialStack(): PopupRoute[] {
  const params = new URLSearchParams(location.search);
  const found = routeFromHash();
  // 작은 창은 하위 칸이 없는 주소(#security)도 첫 하위 칸을 그리니, 스택에도 그 칸을 적어 같은 화면이 두 번 쌓이지 않게 한다(설정은 목록).
  const first = found.section === 'settings' || found.sub ? undefined : sections.find((s) => s.id === found.section)?.subs?.[0]?.id;
  const route: Route = first ? { ...found, sub: first } : found;
  const panel = params.get('panel') ?? '';
  const tab = params.get('tab');
  return [{
    ...(route.section === 'settings' && ['privacy', 'field-buttons'].includes(panel) ? { section: 'settings', sub: 'input' } : route),
    editId: params.get('edit') ?? undefined,
    historyId: params.get('history') ?? undefined,
    tab: tab === 'qr' ? 'qr' : undefined,
  }];
}

export function App() {
  const t = useT();
  const [current, setCurrent] = useState<Route>(routeFromHash);
  // 복구 코드를 보이는 동안(RecoveryStep 이 알린다)은 목차·뒤로·해시 이동으로 그 화면을 떠나지 못하게 한다.
  const [navLocked, setNavLocked] = useState(false);
  const lockedHash = useRef<string | null>(null);
  useEffect(() => {
    const onLock = (e: Event) => {
      const on = (e as CustomEvent<boolean>).detail === true;
      lockedHash.current = on ? location.hash : null;
      setNavLocked(on);
    };
    window.addEventListener('manage-nav-lock', onLock);
    return () => window.removeEventListener('manage-nav-lock', onLock);
  }, []);
  const [zoom, setZoom] = useState(100);
  const [screenForward, setScreenForward] = useState(true);
  useEffect(() => {
    let alive = true;
    let changed = false;
    const apply = (settings: Awaited<ReturnType<typeof loadSettings>>) => {
      if (!alive) return;
      document.documentElement.dataset.theme = settings.theme;
      setZoom(settings.zoom);
    };
    const off = onSettingsChanged((settings) => { changed = true; apply(settings); });
    void loadSettings().then((settings) => { if (!changed) apply(settings); }, () => undefined);
    const onHash = () => {
      if (lockedHash.current !== null) {
        if (location.hash !== lockedHash.current) history.replaceState(null, '', lockedHash.current || location.pathname + location.search);
        return;
      }
      setCurrent(routeFromHash());
      // 작업 창을 재사용해 해시만 바뀐 경우, compact 화면이 쓰는 stack 도 새 섹션 하나로 다시 세운다.
      if (new URLSearchParams(location.search).get('compact') === '1') setStack(initialStack());
    };
    window.addEventListener('hashchange', onHash);
    return () => { alive = false; off(); window.removeEventListener('hashchange', onHash); };
  }, []);
  // 관리자가 백업을 껐으면 백업·복원에는 파일 가져오기와 초기화만 남긴다. 직접 주소(#backup/export)는 영역 쪽이 안내 문구로 막는다.
  const [noBackup, setNoBackup] = useState(false);
  useEffect(() => {
    let alive = true;
    const refresh = () => void readPolicy().then((p) => alive && setNoBackup(p.disableBackup));
    refresh();
    const off = onPolicyChanged(refresh);
    return () => { alive = false; off(); };
  }, []);
  const [stack, setStack] = useState<PopupRoute[]>(initialStack);
  if (new URLSearchParams(location.search).get('compact') === '1') {
    return <div class="popup" data-app="manage" data-open-name="window" style={{ zoom: zoom / 100, '--popup-zoom': zoom / 100 }}>
      {stack.map((route, index) => {
        const active = index === stack.length - 1;
        const keep = route.section === 'settings'
          || (route.section === 'accounts' && route.sub !== 'trash' && !route.editId && !route.historyId);
        return active || keep ? <PopupScreen key={`${index}:${route.section}:${route.sub ?? ''}:${route.editId ?? ''}:${route.historyId ?? ''}:${route.tab ?? ''}`}
          route={route} active={active} animate={screenForward} toolbarPopup={false}
          onNavigate={(next) => {
            setScreenForward(true);
            setStack((s) => pushRoute(s, next));
          }}
          onBack={() => {
            if (lockedHash.current !== null) return;
            setScreenForward(false);
            if (stack.length > 1) setStack((s) => s.slice(0, -1));
            else window.close();
          }} /> : null;
      })}
    </div>;
  }
  const active = sections.find((s) => s.id === current.section) ?? sections[0];
  const subs = visibleSubs(active, noBackup);
  const sub = subs.find((s) => s.id === current.sub) ?? (current.sub && active.subs?.find((s) => s.id === current.sub)) ?? subs[0];
  const Body = sub?.component ?? active.component;

  return (
    <div class="manage" data-app="manage" style={{ zoom: zoom / 100 }}>
      <nav class="manage-nav">
        <b class="manage-brand">Popout {t('manage.title')}</b>
        {navLocked && (
          <p class="muted" role="status" data-role="nav-locked-note">
            {t('lock.recovery.navLocked')}
          </p>
        )}
        {sections.map((s) => (
          <a
            key={s.id}
            href={`#${s.id}`}
            data-section-link={s.id}
            aria-current={s.id === active.id}
            aria-disabled={navLocked || undefined}
            tabIndex={navLocked ? -1 : undefined}
            onClick={(e) => {
              if (lockedHash.current !== null) e.preventDefault();
            }}
          >
            {t(s.titleKey)}
          </a>
        ))}
      </nav>
      <main class="manage-main">
        <h1>{t(active.titleKey)}</h1>
        {subs.length > 1 && (
          <div class="sub-tabs" role="tablist" data-role="sub-tabs">
            {subs.map((s) => (
              <a
                key={s.id}
                role="tab"
                href={routeHash({ section: active.id, sub: s.id })}
                data-role={`sub-${s.id}`}
                aria-selected={s.id === sub?.id}
                aria-disabled={navLocked || undefined}
                tabIndex={navLocked ? -1 : undefined}
                onClick={(e) => {
                  if (lockedHash.current !== null) e.preventDefault();
                }}
              >
                {t(s.titleKey)}
              </a>
            ))}
          </div>
        )}
        {Body && <Body key={`${active.id}/${sub?.id ?? ''}`} />}
      </main>
    </div>
  );
}
