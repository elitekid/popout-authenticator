import { useRef, useState } from 'preact/hooks';
import type { AccountDraft } from '../../../core/account';
import { CorruptVaultError, WrongSecretError } from '../../../core/crypto/errors';
import type { ImportMeta } from '../../../core/import/types';
import { LockedError } from '../../../store/errors';
import { buildRawCopy, isRawCopy, openRawCopy, replaceWithRawCopy } from '../../../store/recover';
import { addDrafts, createVault, loadAccounts, readVaultFile } from '../../../store/vault';
import type { useT } from '../../shared/use-t';
import { FileDrop } from '../../shared/FileDrop';
import { downloadText, today } from './download';

type T = ReturnType<typeof useT>;

export function RawSave({ t, big = false }: { t: T; big?: boolean }) {
  const [failed, setFailed] = useState(false);
  const save = async () => {
    try {
      downloadText(`popout-authenticator-raw-${today()}.json`, await buildRawCopy(), 'application/json');
      setFailed(false);
    } catch {
      setFailed(true);
    }
  };
  return (
    <>
      <button
        type="button"
        class={big ? 'primary backup-big' : undefined}
        data-role="raw-save"
        onClick={() => void save()}
      >
        {t('backup.raw.save')}
      </button>
      {failed && (
        <p class="error" role="alert">
          {t('add.error.save')}
        </p>
      )}
    </>
  );
}

type Result = { added: number; duplicates: number };

// 금고가 있는데 내용이 손상돼 열리지 않을 때만 true. 잠김 등 다른 실패는 그대로 위로 올린다.
async function currentVaultCorrupt(): Promise<boolean> {
  if (!(await readVaultFile())) return false;
  try {
    await loadAccounts();
    return false;
  } catch (error) {
    if (error instanceof CorruptVaultError) return true;
    if (error instanceof LockedError) return false;
    throw error;
  }
}

export function RawImport({ t, showSave }: { t: T; showSave: boolean }) {
  // 비밀번호를 물을 때 사본 글을 들고 있는다.
  const [pending, setPending] = useState<{ text: string; wrong: boolean } | null>(null);
  const [password, setPassword] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 파일을 받은 순간부터 가져오기가 끝날 때까지 다음 파일·비밀번호를 받지 않는다(상태 갱신 전 연이은 끌어 넣기 포함).
  const running = useRef(false);

  const open = async (text: string, pw?: string) => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      if (!isRawCopy(text)) {
        setPending(null);
        setError('backup.raw.notRaw');
        return;
      }
      // 현재 금고가 손상돼 있으면 그것을 풀려 하지 않고 사본으로 바로 바꾼다.
      if (await currentVaultCorrupt()) {
        const restored = await replaceWithRawCopy(text, pw === undefined ? undefined : { password: pw });
        setPending(null);
        setResult({ added: restored, duplicates: 0 });
        return;
      }
      const accounts = (await openRawCopy(text, pw === undefined ? undefined : { password: pw })).filter(
        (a) => a.deletedAt === undefined,
      );
      const drafts: AccountDraft[] = accounts.map((a) => ({
        type: a.type,
        issuer: a.issuer,
        label: a.label,
        secret: a.secret,
        algorithm: a.algorithm,
        digits: a.digits,
        period: a.period,
        ...(a.counter !== undefined ? { counter: a.counter } : {}),
      }));
      const meta: ImportMeta[] = accounts.map((a) => ({
        pinned: a.pinned,
        ...(a.group !== undefined ? { group: a.group } : {}),
        note: a.note,
        matchHosts: a.matchHosts,
        ...(a.iconId !== undefined ? { iconId: a.iconId } : {}),
      }));
      if (!(await readVaultFile())) {
        try {
          await createVault();
        } catch {
          // 다른 창이 먼저 만들었을 수 있다.
        }
      }
      const out = await addDrafts(drafts, meta);
      setPending(null);
      setResult({ added: out.added.length, duplicates: out.duplicates });
    } catch (e) {
      if (e instanceof LockedError || e instanceof WrongSecretError) {
        setPending({ text, wrong: e instanceof WrongSecretError });
      } else {
        setPending(null);
        setError('backup.raw.error');
      }
    } finally {
      setBusy(false);
    }
  };

  const onFile = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = '';
    if (!file || running.current) return;
    running.current = true;
    // 읽는 동안에도 파일 칸을 막아, 다른 파일 이름이 대신 보이지 않게 한다.
    setBusy(true);
    // 새 파일을 받으면 앞 파일의 비밀번호 물음을 바로 걷어, 앞 파일 비밀번호가 새 파일에 쓰이지 않게 한다.
    setPending(null);
    setPassword('');
    try {
      await open(await file.text());
    } catch {
      setError('backup.raw.error');
      setBusy(false);
    } finally {
      running.current = false;
    }
  };

  const submit = async (e: Event) => {
    e.preventDefault();
    if (running.current || !pending || password === '') return;
    running.current = true;
    const pw = password;
    setPassword('');
    try {
      await open(pending.text, pw);
    } finally {
      running.current = false;
    }
  };

  return (
    <section class="backup-raw" data-role="raw">
      <h2>{t('backup.raw.title')}</h2>
      {showSave && <RawSave t={t} />}
      <div>
        <span>{t('backup.raw.import')}</span>
        <FileDrop
          accept=".json,application/json"
          data-role="raw-file"
          disabled={busy}
          aria-label={t('backup.raw.import')}
          onInputChange={onFile}
        />
      </div>
      {pending && (
        <form class="backup-ask" data-role="raw-ask" onSubmit={(e) => void submit(e)}>
          <label>
            <span>{t('backup.raw.password')}</span>
            <input
              type="password"
              class="field"
              data-role="raw-password"
              value={password}
              onInput={(e) => setPassword(e.currentTarget.value)}
            />
          </label>
          {pending.wrong && (
            <p class="error" role="alert">
              {t('backup.wrong')}
            </p>
          )}
          <button type="submit" class="primary" data-role="raw-password-submit" disabled={busy}>
            {t('backup.submit')}
          </button>
        </form>
      )}
      {result && (
        <p class="ok" data-role="raw-result" data-added={result.added} data-duplicates={result.duplicates}>
          {t('backup.raw.result', result)}
        </p>
      )}
      {error && (
        <p class="error" role="alert">
          {t(error)}
        </p>
      )}
    </section>
  );
}
