import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { CorruptVaultError } from '../../../core/crypto/errors';
import { LockedError } from '../../../store/errors';
import { onPolicyChanged, readPolicy, type Policy } from '../../../store/policy';
import { loadAccounts, onVaultChanged, readVaultFile } from '../../../store/vault';
import { UnlockForm } from '../../shared/UnlockForm';
import { useT } from '../../shared/use-t';
import { openTaskWindow, useScreenContext } from '../../shared/screen-context';
import { ExportPanel } from './ExportPanel';
import { RawImport, RawSave } from './RawPanel';
import { SnapshotPanel } from './SnapshotPanel';
import { ComparePanel } from './ComparePanel';

type State =
  | { kind: 'loading' }
  | { kind: 'locked' }
  | { kind: 'corrupt' }
  | { kind: 'error' }
  | { kind: 'ready'; lockOn: boolean };

export type BackupPart = 'export' | 'import' | 'snapshots' | 'advanced';

// 백업·복원 영역의 하위 칸 하나를 그린다. 칸마다 따로 그려지며 금고는 칸마다 한 번만 읽는다.
export function BackupSection({ part }: { part: BackupPart }) {
  const t = useT();
  const { toolbarPopup } = useScreenContext();
  const [windowFailed, setWindowFailed] = useState(false);
  const openWindow = (route: 'backup/export' | 'backup/advanced') =>
    void openTaskWindow(route).catch(() => setWindowFailed(true));
  const [state, setState] = useState<State>({ kind: 'loading' });
  // 관리자 정책: 읽기 전(null)에는 내보내기 영역을 그리지 않아 잠깐 보였다 사라지지 않게 한다.
  const [policy, setPolicy] = useState<Policy | null>(null);
  const sequence = useRef(0);

  useEffect(() => {
    let alive = true;
    const refresh = () => void readPolicy().then((next) => alive && setPolicy(next));
    refresh();
    const off = onPolicyChanged(refresh);
    return () => { alive = false; off(); };
  }, []);

  const load = useCallback(async () => {
    const mine = ++sequence.current;
    try {
      const file = await readVaultFile();
      if (file) await loadAccounts();
      if (mine !== sequence.current) return;
      setState({ kind: 'ready', lockOn: file !== null && file.lock !== 'none' });
    } catch (error) {
      if (mine !== sequence.current) return;
      if (error instanceof LockedError) setState({ kind: 'locked' });
      else if (error instanceof CorruptVaultError) setState({ kind: 'corrupt' });
      else setState({ kind: 'error' });
    }
  }, []);

  useEffect(() => {
    void load();
    const offVault = onVaultChanged(() => void load());
    // 다른 창·자동 잠금으로 잠기면 만든 내보내기·QR 을 바로 걷는다.
    const onSession = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== 'session' || !('vaultKey' in changes)) return;
      if (changes.vaultKey.newValue === undefined) {
        sequence.current++;
        setState((prev) => (prev.kind === 'ready' && prev.lockOn ? { kind: 'locked' } : prev));
      }
      void load();
    };
    chrome.storage.onChanged.addListener(onSession);
    return () => {
      sequence.current++;
      offVault();
      chrome.storage.onChanged.removeListener(onSession);
    };
  }, [load]);

  // 관리자가 백업을 끄면 가져오기·비교 칸은 위의 파일 가져오기만 남기고 이 부분은 그리지 않는다.
  if (part === 'import' && policy?.disableBackup && state.kind !== 'corrupt') return null;
  if (state.kind === 'loading' || policy === null) return <div class="screen-loading" role="status">{t('popup.loading')}</div>;
  // 관리자가 백업을 껐으면 영역을 막는다. 금고가 손상됐을 때의 복구(자동 스냅샷·원시 사본 가져오기)만 남기고 내보내기는 숨긴다.
  if (policy.disableBackup && state.kind !== 'corrupt') {
    return (
      <div class="backup" data-section="backup" data-part={part}>
        <p class="muted" data-role="backup-blocked">{t('backup.policy.noBackup')}</p>
      </div>
    );
  }

  const ready = state.kind === 'ready';
  const corrupt = state.kind === 'corrupt';
  // 정책: 내보내기를 막으면 원시 사본 저장도 숨기고, 비밀번호를 강제하는데 잠금이 꺼져 있으면 가져오기도 막는다.
  const showRaw = part === 'advanced' && (ready || corrupt) && !(policy.enforcePassword && ready && !state.lockOn);

  return (
    <div class="backup" data-section="backup" data-part={part}>
      {state.kind === 'locked' && <UnlockForm onUnlocked={() => void load()} />}
      {state.kind === 'error' && (
        <p class="error" role="alert">
          {t('backup.loadError')}
        </p>
      )}
      {corrupt && (
        <div class="backup-alert" data-role="corrupt">
          <p>{t(policy.disableBackup ? 'backup.corrupt.advanced' : 'backup.corrupt')}</p>
          {!policy.disableExport && !policy.disableBackup && (toolbarPopup
            ? <button type="button" onClick={() => openWindow('backup/advanced')}>{t('backup.raw.save')}</button>
            : <RawSave t={t} big />)}
        </div>
      )}
      {ready && part === 'export' && (policy.disableExport ? (
        <p class="muted" data-role="export-blocked">
          {t('backup.policy.noExport')}
        </p>
      ) : toolbarPopup
        ? <section class="backup-export"><button type="button" data-role="backup-file-window" onClick={() => openWindow('backup/export')}>{t('backup.export.title')}</button></section>
        : <ExportPanel t={t} lockOn={state.lockOn} />)}
      {ready && part === 'import' && <ComparePanel t={t} />}
      {(ready || corrupt) && part === 'snapshots' && <SnapshotPanel t={t} />}
      {/* 관리자가 백업을 꺼 스냅샷 칸이 숨었어도, 손상된 금고는 고급 칸에서 스냅샷으로 되살릴 수 있게 한다. */}
      {corrupt && part === 'advanced' && policy.disableBackup && <SnapshotPanel t={t} />}
      {showRaw && (toolbarPopup
        ? <section class="backup-raw"><button type="button" data-role="raw-file-window" onClick={() => openWindow('backup/advanced')}>{t('backup.raw.import')}</button></section>
        : <RawImport t={t} showSave={ready && !policy.disableExport && !policy.disableBackup} />)}
      {part === 'export' && (
        <p class="muted" data-role="backup-notice">
          {t('backup.notice')}
        </p>
      )}
      {windowFailed && <p class="error" role="alert">{t('backup.loadError')}</p>}
    </div>
  );
}
