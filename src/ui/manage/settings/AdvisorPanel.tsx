import { useEffect, useRef, useState } from 'preact/hooks';
import { supportsBrowserSync } from '../../../core/browser';
import { onPolicyChanged, readPolicy } from '../../../store/policy';
import { loadSettings, onSettingsChanged } from '../../../store/settings';
import { isSyncActive } from '../../../store/sync';
import { readVaultFile } from '../../../store/vault';
import type { Account } from '../../../core/types';
import { backupSignature, type BackupInfo } from '../../popup/logic';
import type { PanelProps } from './panel-props';

type Level = 'danger' | 'warning' | 'info';
type Item = { id: string; level: Level; link?: string; messageKey?: string };

type View = { items: Item[]; hasIgnored: boolean };

function asBackupInfo(raw: unknown): BackupInfo | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { at, sig } = raw as { at?: unknown; sig?: unknown };
  return typeof at === 'number' && typeof sig === 'string' ? { at, sig } : null;
}

function asIgnored(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [];
}

// 금고·설정·저장 값에서 지금 권할 항목을 계산한다. 계정은 계정 목록이 이미 읽은 것을 받아 다시 복호화하지 않는다.
async function compute(accounts: Account[]): Promise<View> {
  const [file, settings, local] = await Promise.all([
    readVaultFile(),
    loadSettings(),
    chrome.storage.local.get(['backupInfo', 'advisorIgnore']),
  ]);
  const ignored = asIgnored(local.advisorIgnore);
  const found: Item[] = [];

  const lockOff = !!file && file.lock === 'none';
  if (lockOff) found.push({ id: 'password', level: 'danger', link: '#security/lock' });

  // 관리자가 백업을 껐으면 백업 권고를 내지 않는다.
  if (file && !(await readPolicy()).disableBackup) {
    const backupInfo = asBackupInfo(local.backupInfo);
    if (accounts.length > 0 && (!backupInfo || backupInfo.sig !== backupSignature(accounts))) {
      found.push({ id: 'backup', level: 'warning', link: '#backup/export' });
    }
  }

  // 동기화가 켜졌는데 잠금이 없어 못 도는 경우는 위 'password' 항목과 같은 곳(금고 잠금)으로 보내므로 겹쳐 내지 않는다.
  if (supportsBrowserSync() && file && !isSyncActive(settings, file) && !(settings.syncEnabled && lockOff)) found.push(
    settings.syncEnabled
      ? { id: 'sync', level: 'info', messageKey: 'settings.sync.status.needs-lock', link: '#security/lock' }
      : { id: 'sync', level: 'info', link: '#settings/sync' },
  );
  if (!settings.siteWarnEnabled) found.push({ id: 'siteWarn', level: 'warning', link: '#settings/input' });
  if (!settings.suggestionsEnabled) found.push({ id: 'suggestions', level: 'info', link: '#settings/input' });

  return { items: found.filter((item) => !ignored.includes(item.id)), hasIgnored: ignored.length > 0 };
}

// 계정 목록 위의 권장 작업 띠. 읽는 중이거나 보일 것이 없으면 그리지 않는다.
// 금고가 바뀌면 계정 목록이 다시 읽어 accounts 가 바뀌므로 금고 변화는 따로 구독하지 않는다.
export function AdvisorPanel({ t, accounts }: Pick<PanelProps, 't'> & { accounts: Account[] }) {
  const [view, setView] = useState<View | null>(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef(accounts);
  latest.current = accounts;
  const refreshRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    let alive = true;
    let seq = 0;
    const refresh = () => {
      const mine = ++seq;
      void compute(latest.current).then(
        (next) => alive && mine === seq && setView(next),
        () => alive && mine === seq && setFailed(true),
      );
    };
    refreshRef.current = refresh;
    const onLocal = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && ('backupInfo' in changes || 'advisorIgnore' in changes)) refresh();
    };
    const offPolicy = onPolicyChanged(refresh);
    const offSettings = onSettingsChanged(refresh);
    chrome.storage.onChanged.addListener(onLocal);
    return () => {
      alive = false;
      offPolicy();
      offSettings();
      chrome.storage.onChanged.removeListener(onLocal);
    };
  }, []);
  // 처음과 계정 목록이 바뀔 때 다시 계산한다.
  useEffect(() => refreshRef.current(), [accounts]);

  const ignore = async (id: string) => {
    setFailed(false);
    try {
      const got = await chrome.storage.local.get('advisorIgnore');
      const list = asIgnored(got.advisorIgnore);
      if (!list.includes(id)) await chrome.storage.local.set({ advisorIgnore: [...list, id] });
    } catch { setFailed(true); }
  };

  const showAgain = () => { setFailed(false); void chrome.storage.local.set({ advisorIgnore: [] }).catch(() => setFailed(true)); };

  if (!failed && (view === null || (view.items.length === 0 && !view.hasIgnored))) return null;

  return (
    <section class="advisor advisor-band" data-role="advisor" aria-label={t('advisor.title')}>
      {failed && <p class="error" role="alert">{t('common.actionError')}</p>}
      {view && view.items.length > 0 && (
        <ul class="advisor-list">
          {view.items.map((item) => (
            <li key={item.id} class={`advisor-${item.level}`} data-role="advisor-item" data-id={item.id} data-level={item.level}>
              <span>{t(item.messageKey ?? `advisor.${item.id}`)}</span>
              {item.link && (
                <a href={item.link} data-role="advisor-link">
                  {t('advisor.go')}
                </a>
              )}
              <button type="button" data-role="advisor-ignore" data-id={item.id} onClick={() => void ignore(item.id)}>
                {t('advisor.ignore')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {view?.hasIgnored && (
        <button type="button" class="link" data-role="advisor-reset" onClick={showAgain}>
          {t('advisor.reset')}
        </button>
      )}
    </section>
  );
}
