import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { supportsPasskeys } from '../../core/browser';
import { WrongSecretError } from '../../core/crypto/errors';
import { normalizeRecoveryCode } from '../../core/crypto/recovery';
import { confirmRecoveryCode, unlockWithPassword, unlockWithRecoveryCode } from '../../store/lock';
import { loadSettings } from '../../store/settings';
import { readVaultFile } from '../../store/vault';
import { openPasskeyUnlock } from '../popup/open-actions';
import { passkeyErrorKey } from './passkey';
import { useT } from './use-t';

type StorageListener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => void;

// 잠기면 부른다. 이미 잠긴 채 자동 잠금이 다시 돌면 세션 키는 그대로 없으니 lockNow 가 올리는 잠금 횟수도 본다.
// 풀리면(세션 키가 생기면) onUnlockedKey 를 부른다.
function onRelock(cb: () => void, onUnlockedKey: () => void = () => undefined): () => void {
  const listener: StorageListener = (changes, area) => {
    if (area !== 'session') return;
    if (('vaultKey' in changes && changes.vaultKey.newValue === undefined) || 'lockEpoch' in changes) cb();
    else if ('vaultKey' in changes && changes.vaultKey.newValue !== undefined) onUnlockedKey();
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

// 새 복구 코드는 4글자마다 띄어 보인다.
const spacedCode = (code: string) => code.replace(/(.{4})(?=.)/g, '$1 ');

// 복구 코드로 푼 뒤 새 코드를 보이는 창. 풀리면 영역이 이 양식을 걷으므로 body 에 따로 그린다.
function NewRecovery({ code, onClose }: { code: string; onClose: (confirmed: boolean) => void }) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      // RecoveryStep 과 같이, 설정이 켜져 있으면 일정 시간 뒤 클립보드를 비운다.
      if ((await loadSettings().catch(() => null))?.clipboardClearAfterCopy) {
        await chrome.runtime.sendMessage({ type: 'clipboard-copied', code }).catch(() => undefined);
      }
    } catch {
      // 복사에 실패해도 화면의 코드를 적어 둘 수 있다.
    }
  };

  return (
    <dialog
      ref={ref}
      data-role="new-recovery"
      aria-label={t('lock.recovery.new.title')}
      onCancel={(e) => e.preventDefault()}
      style={{ maxWidth: '420px', padding: '16px', border: '1px solid var(--border)', borderRadius: '12px', background: 'var(--bg)', color: 'var(--fg)' }}
    >
      <div class="unlock-form">
        <p>{t('popup.recovery.new')}</p>
        <p class="lock-code" data-role="new-recovery-code" data-code={code}>
          {spacedCode(code)}
        </p>
        <div class="lock-actions">
          <button type="button" data-role="new-recovery-copy" onClick={() => void copy()}>
            {copied ? t('popup.copied') : t('popup.recovery.copy')}
          </button>
          <button type="button" class="primary" data-role="new-recovery-done" onClick={() => onClose(true)}>
            {t('popup.recovery.done')}
          </button>
        </div>
      </div>
    </dialog>
  );
}

function showNewRecovery(code: string, done: () => void) {
  const host = document.createElement('div');
  document.body.append(host);
  let closed = false;
  // 그리기 전에 바로 구독한다. 보이는 사이 다시 잠기면 확인 없이 걷는다(옛 코드가 남아 있어 잠기지 않는다).
  const offRelock = onRelock(() => close(false));
  const close = (confirmed: boolean) => {
    if (closed) return;
    closed = true;
    offRelock();
    render(null, host);
    host.remove();
    if (!confirmed) return;
    // 새 코드를 받았다고 확인한 뒤에야 옛 코드를 없앤다. 실패해도 옛 코드가 남아 있어 잠기지 않는다.
    void confirmRecoveryCode(code).catch(() => undefined);
    done();
  };
  render(<NewRecovery code={code} onClose={close} />, host);
}

// 관리 페이지가 잠겨 있을 때 쓰는 풀기 양식(비밀번호·복구 코드·패스키). 풀리면 onUnlocked 를 부른다.
export function UnlockForm({ onUnlocked }: { onUnlocked: () => void }) {
  const t = useT();
  const [mode, setMode] = useState<'password' | 'recovery'>('password');
  const [password, setPassword] = useState('');
  const [recoveryInput, setRecoveryInput] = useState('');
  const [wrong, setWrong] = useState<'none' | 'wrong' | 'failed'>('none');
  const [hasPrf, setHasPrf] = useState(false);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyError, setPasskeyError] = useState<string | null>(null);
  const passkeyAbort = useRef<AbortController | null>(null);
  const recoveryBusy = useRef(false);
  const alive = useRef(true);
  // 양식이 걷힌 뒤에도 남은 패스키 요청이 다시 잠김을 듣게, 재잠금 구독 해제를 요청이 끝날 때로 미룰 수 있다.
  const releaseRelock = useRef<(() => void) | null>(null);
  const unlocked = useRef(onUnlocked);
  unlocked.current = onUnlocked;

  useEffect(() => {
    alive.current = true;
    void readVaultFile().then(
      (file) => {
        if (alive.current) setHasPrf(supportsPasskeys() && file !== null && file.wrappedKeys.some((k) => k.kind === 'prf'));
      },
      () => undefined,
    );
    const cancel = () => passkeyAbort.current?.abort();
    // 풀림이 이미 저장됐으면, 그 알림을 받은 영역이 이 양식을 걷어도 패스키 요청을 취소하지 않는다
    // (취소하면 unlockWithPrf 가 방금 넣은 세션 키를 다시 지운다). 대신 요청이 끝날 때까지 재잠금을 계속 듣고,
    // 그사이 다시 잠기면 취소해 뒤늦게 세션 키를 되살리지 않게 한다.
    let landed = false;
    window.addEventListener('pagehide', cancel);
    // 팝업과 같이, 패스키를 기다리는 사이 다시 잠기면 그 요청을 걷는다.
    const offRelock = onRelock(() => { landed = false; cancel(); }, () => { landed = true; });
    return () => {
      alive.current = false;
      window.removeEventListener('pagehide', cancel);
      if (landed && passkeyAbort.current) {
        releaseRelock.current = offRelock;
        return;
      }
      offRelock();
      cancel();
    };
  }, []);

  const unlockPasskey = async () => {
    if (passkeyAbort.current) return;
    const controller = new AbortController();
    passkeyAbort.current = controller;
    setPasskeyBusy(true);
    setPasskeyError(null);
    try {
      await openPasskeyUnlock({ signal: controller.signal });
      if (!controller.signal.aborted) unlocked.current();
    } catch (error) {
      if (!controller.signal.aborted && alive.current) setPasskeyError(passkeyErrorKey(error));
    } finally {
      if (passkeyAbort.current === controller) {
        passkeyAbort.current = null;
        if (alive.current) setPasskeyBusy(false);
      }
      if (!alive.current) {
        releaseRelock.current?.();
        releaseRelock.current = null;
      }
    }
  };

  const submitPassword = async () => {
    if (password === '' || passkeyAbort.current) return;
    const value = password;
    setPassword('');
    setPasskeyError(null);
    try {
      await unlockWithPassword(value);
      setWrong('none');
      onUnlocked();
    } catch (error) {
      setWrong(error instanceof WrongSecretError ? 'wrong' : 'failed');
    }
  };

  const submitRecovery = async () => {
    if (recoveryInput.trim() === '' || recoveryBusy.current || passkeyAbort.current) return;
    let code: string;
    try {
      code = normalizeRecoveryCode(recoveryInput);
    } catch {
      setRecoveryInput('');
      setWrong('wrong');
      return;
    }
    setPasskeyError(null);
    setRecoveryInput('');
    recoveryBusy.current = true;
    // 푸는 사이 다른 창에서 잠갔으면 새 코드를 보이지 않는다(잠금 영역에서 새로 만들 수 있다).
    let relocked = false;
    const off = onRelock(() => { relocked = true; });
    try {
      const { recoveryCode } = await unlockWithRecoveryCode(code);
      if (alive.current) setWrong('none');
      if (!relocked) {
        showNewRecovery(recoveryCode, () => {
          if (alive.current) unlocked.current();
        });
      }
    } catch (error) {
      if (alive.current) setWrong(error instanceof WrongSecretError ? 'wrong' : 'failed');
    } finally {
      off();
      recoveryBusy.current = false;
    }
  };

  const switchMode = () => {
    setMode(mode === 'password' ? 'recovery' : 'password');
    setPassword('');
    setRecoveryInput('');
    setWrong('none');
    setPasskeyError(null);
  };

  const recovery = mode === 'recovery';

  return (
    <form
      class="unlock-form"
      data-role="unlock-form"
      onSubmit={(e) => {
        e.preventDefault();
        void (recovery ? submitRecovery() : submitPassword());
      }}
    >
      <div class="badge" aria-hidden="true">
        <svg viewBox="0 0 24 24">
          <rect x="5" y="11" width="14" height="9" rx="2.5" />
          <path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
        </svg>
      </div>
      <p class="unlock-title">{t('popup.unlock.title')}</p>
      <p class="unlock-hint">{t('popup.unlock.hint')}</p>
      {hasPrf && (
        <button
          type="button"
          class="primary"
          data-role="unlock-passkey"
          disabled={passkeyBusy}
          aria-busy={passkeyBusy}
          onClick={() => void unlockPasskey()}
        >
          {t('popup.unlock.passkey')}
        </button>
      )}
      {passkeyError && <p class="error" role="alert">{t(passkeyError)}</p>}
      {recovery ? (
        <input
          type="text"
          class="field"
          data-role="unlock-recovery"
          autoComplete="off"
          spellcheck={false}
          aria-label={t('popup.unlock.recovery')}
          placeholder={t('popup.unlock.recovery')}
          value={recoveryInput}
          onInput={(e) => {
            setRecoveryInput(e.currentTarget.value);
            setWrong('none');
          }}
        />
      ) : (
        <input
          type="password"
          class="field"
          data-role="unlock-password"
          aria-label={t('popup.unlock.password')}
          placeholder={t('popup.unlock.password')}
          value={password}
          onInput={(e) => {
            setPassword(e.currentTarget.value);
            setWrong('none');
          }}
        />
      )}
      {wrong !== 'none' && (
        <p class="error" role="alert">
          {t(wrong === 'failed' ? 'popup.unlock.failed' : recovery ? 'popup.unlock.recoveryWrong' : 'popup.unlock.wrong')}
        </p>
      )}
      <button
        type="submit"
        class={hasPrf ? undefined : 'primary'}
        data-role={recovery ? 'unlock-recovery-submit' : 'unlock-submit'}
        disabled={passkeyBusy}
      >
        {t('popup.unlock.submit')}
      </button>
      <button
        type="button"
        class="link"
        data-role="unlock-recovery-toggle"
        disabled={passkeyBusy}
        onClick={switchMode}
      >
        {t(recovery ? 'popup.unlock.passwordToggle' : 'popup.unlock.recoveryToggle')}
      </button>
    </form>
  );
}
