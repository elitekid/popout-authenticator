import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Account } from '../../../core/types';
import { LockedError, NoVaultError } from '../../../store/errors';
import { RestoreDuplicateError, TRASH_DAYS, emptyTrash, listTrash, restoreFromTrash } from '../../../store/trash';
import { onVaultChanged } from '../../../store/vault';
import { UnlockForm } from '../../shared/UnlockForm';
import { useT } from '../../shared/use-t';

const DAY_MS = 86_400_000;
// 확인을 연 삭제 건(id·deletedAt). 다른 창에서 복원·다시 버리면 다른 건으로 보고 확인을 닫는다.
type Target = Pick<Account, 'id' | 'deletedAt'>;
type TrashPanel = ({ kind: 'menu' | 'purge' } & Target) | { kind: 'empty'; targets: Target[] };
const target = (a: Account): Target => ({ id: a.id, deletedAt: a.deletedAt });

function daysLeft(a: Account, now: number): number {
  const passed = Math.floor((now - (a.deletedAt ?? now)) / DAY_MS);
  return Math.max(0, TRASH_DAYS - Math.max(0, passed));
}

export function TrashSection() {
  const t = useT();
  const [list, setList] = useState<Account[] | null>(null);
  const [locked, setLocked] = useState(false);
  const [failed, setFailed] = useState<'load' | 'action' | 'duplicate' | null>(null);
  const [panel, setPanel] = useState<TrashPanel | null>(null);
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const moreButton = useRef<HTMLButtonElement>(null);
  const emptyButton = useRef<HTMLButtonElement>(null);
  const panelButton = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    if (!panel) return;
    panelButton.current?.focus();
    if (panel.kind !== 'menu') return;
    const outside = (event: MouseEvent) => {
      if (!moreButton.current?.parentElement?.contains(event.target as Node)) setPanel(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setPanel(null);
      moreButton.current?.focus();
    };
    document.addEventListener('click', outside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('click', outside, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [panel]);

  const load = useCallback(async () => {
    const mine = ++sequence.current;
    try {
      const next = await listTrash();
      if (mine !== sequence.current) return;
      setList(next);
      const same = (x: Target) => next.some((a) => a.id === x.id && a.deletedAt === x.deletedAt);
      setPanel((current) => {
        if (!current) return null;
        if (current.kind === 'empty') return current.targets.length === next.length && current.targets.every(same) ? current : null;
        return same(current) ? current : null;
      });
      setLocked(false);
      setFailed(null);
    } catch (error) {
      if (mine !== sequence.current) return;
      if (error instanceof LockedError) { setList(null); setPanel(null); setLocked(true); }
      // 금고가 아직 없으면 빈 휴지통으로 본다.
      else if (error instanceof NoVaultError) { setList([]); setPanel(null); setLocked(false); setFailed(null); }
      else setFailed('load');
    }
  }, []);

  useEffect(() => {
    void load();
    const offVault = onVaultChanged(() => void load());
    const onSession = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== 'session' || !('vaultKey' in changes)) return;
      if (changes.vaultKey.newValue === undefined) {
        sequence.current++;
        setList(null);
        setPanel(null);
        setLocked(true);
        // 초기화로 금고까지 지워졌으면 다시 읽어 빈 휴지통으로 보인다.
        void load();
      } else void load();
    };
    chrome.storage.onChanged.addListener(onSession);
    return () => { sequence.current++; offVault(); chrome.storage.onChanged.removeListener(onSession); };
  }, [load]);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      setFailed(null);
      setPanel(null);
      await load();
    } catch (error) {
      if (error instanceof LockedError) { setPanel(null); setLocked(true); }
      else setFailed(error instanceof RestoreDuplicateError ? 'duplicate' : 'action');
    } finally {
      setBusy(false);
    }
  };

  const now = Date.now();

  return (
    <div class="trash" data-section="trash">
      {!locked && !failed && list === null && <div class="screen-loading" role="status">{t('popup.loading')}</div>}
      {locked && <UnlockForm onUnlocked={() => void load()} />}
      {failed && (
        <p class="error" role="alert">
          {t(failed === 'load' ? 'common.loadError' : failed === 'duplicate' ? 'accounts.error.duplicate' : 'common.actionError')}
        </p>
      )}
      {!locked && list && list.length === 0 && (
        <p class="empty" data-role="trash-empty">
          {t('trash.empty')}
        </p>
      )}
      {!locked && list && list.length > 0 && (
        <>
          <ul class="trash-list">
            {list.map((a) => (
              <li key={a.id} data-role="trash-row" data-account-id={a.id}>
                <div class="trash-row-main">
                  <div class="trash-account">
                    <div class="trash-account-name">
                      <span class="issuer">{a.issuer}</span> <span class="label">{a.label}</span>
                    </div>
                    <span class="muted">{t('trash.daysLeft', { days: daysLeft(a, now) })}</span>
                  </div>
                  <button
                    type="button"
                    data-role="restore"
                    disabled={busy}
                    onClick={() => void run(() => restoreFromTrash([a.id]))}
                  >
                    {t('trash.restore')}
                  </button>
                  <div class="trash-more-wrap">
                    <button
                      type="button"
                      data-role="trash-more"
                      aria-label={t('popup.moreLabel', { issuer: a.issuer, label: a.label })}
                      aria-haspopup="menu"
                      aria-expanded={panel?.kind === 'menu' && panel.id === a.id}
                      disabled={busy}
                      onClick={(event) => {
                        moreButton.current = event.currentTarget;
                        setPanel(panel?.kind === 'menu' && panel.id === a.id ? null : { kind: 'menu', ...target(a) });
                      }}
                    >⋯</button>
                    {panel?.kind === 'menu' && panel.id === a.id && (
                      <div class="menu" role="menu">
                        <button
                          ref={panelButton}
                          type="button"
                          class="mi danger"
                          role="menuitem"
                          data-role="purge"
                          onClick={() => setPanel({ kind: 'purge', ...target(a) })}
                        >
                          {t('trash.purge')}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                {panel?.kind === 'purge' && panel.id === a.id && (
                  <div class="trash-confirm">
                    <p>{t('trash.purge.confirm')}</p>
                    <div class="confirm-actions">
                      <button ref={panelButton} type="button" disabled={busy} onClick={() => {
                        setPanel(null);
                        moreButton.current?.focus();
                      }}>
                        {t('accounts.cancel')}
                      </button>
                      <button
                        type="button"
                        class="danger"
                        data-role="purge-confirm"
                        disabled={busy}
                        onClick={() => void run(() => emptyTrash([target(a)]))}
                      >
                        {t('trash.purge.yes')}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <section class="danger-zone">
            {panel?.kind === 'empty' ? (
              <div class="confirm-actions">
                <button ref={panelButton} type="button" disabled={busy} onClick={() => {
                  setPanel(null);
                  requestAnimationFrame(() => emptyButton.current?.focus());
                }}>
                  {t('accounts.cancel')}
                </button>
                <button
                  type="button"
                  class="danger"
                  data-role="empty-confirm"
                  disabled={busy}
                  onClick={() => void run(() => emptyTrash(panel.targets))}
                >
                  {t('trash.emptyAll.confirmCount', { n: panel.targets.length })}
                </button>
              </div>
            ) : (
              <button
                ref={emptyButton}
                type="button"
                class="danger"
                data-role="empty-trash"
                disabled={busy}
                onClick={() => setPanel({ kind: 'empty', targets: list.map(target) })}
              >
                {t('trash.emptyAll.count', { n: list.length })}
              </button>
            )}
          </section>
        </>
      )}
    </div>
  );
}
