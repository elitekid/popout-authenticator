import type { RefObject } from 'preact';
import { useId, useRef, useState } from 'preact/hooks';
import { useT } from './use-t';

type Props = {
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  // 거짓이면 끌어 넣은 파일을 accept 로 거르지 않고 모두 넘긴다(받는 쪽이 내용으로 판단할 때).
  dropFilter?: boolean;
  hint?: string;
  'data-role'?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
  dropRole?: string;
  inputRef?: RefObject<HTMLInputElement>;
} & (
  | { onFiles: (files: File[]) => void; onInputChange?: never }
  | { onInputChange: (input: HTMLInputElement) => void; onFiles?: never }
);

function accepts(file: File, accept: string): boolean {
  if (!accept.trim()) return true;
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return accept.toLowerCase().split(',').some((part) => {
    const token = part.trim();
    if (token.startsWith('.')) return name.endsWith(token);
    if (token.endsWith('/*')) return type.startsWith(token.slice(0, -1));
    return token !== '' && type === token;
  });
}

export function FileDrop({
  accept = '', multiple = false, disabled = false, dropFilter = true, hint, dropRole, inputRef, onFiles, onInputChange,
  'data-role': inputRole, 'aria-label': label, 'aria-describedby': description,
}: Props) {
  const t = useT();
  const ownRef = useRef<HTMLInputElement>(null);
  const input = inputRef ?? ownRef;
  const hintId = useId();
  const describedBy = description ? `${description} ${hintId}` : hintId;
  const choose = t('common.chooseFile');
  const [over, setOver] = useState(false);
  const [names, setNames] = useState('');

  const select = (files: File[], fromDrop: boolean) => {
    const element = input.current;
    if (disabled || !element || !files.length) return;
    const selection = multiple ? files : files.slice(0, 1);
    setNames(selection.map((file) => file.name).join(', '));
    if (onInputChange) {
      if (fromDrop) {
        const transfer = new DataTransfer();
        for (const file of selection) transfer.items.add(file);
        element.files = transfer.files;
      }
      onInputChange(element);
    } else {
      onFiles(selection);
    }
    element.value = '';
  };

  return (
    <div
      class={`file-drop${over && !disabled ? ' over' : ''}`}
      data-role={dropRole}
      onDragOver={(event) => {
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = disabled ? 'none' : 'copy';
        setOver(!disabled);
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        const dropped = Array.from(event.dataTransfer?.files ?? []);
        select(dropFilter ? dropped.filter((file) => accepts(file, accept)) : dropped, true);
      }}
    >
      <input
        ref={input}
        type="file"
        hidden
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        data-role={inputRole}
        aria-label={label}
        aria-describedby={describedBy}
        onChange={(event) => select(Array.from(event.currentTarget.files ?? []), false)}
      />
      <span class="file-drop-hint muted" id={hintId}>
        {hint && <>{hint} </>}{t('common.fileDropHint')}
      </span>
      <button
        type="button"
        class="file-drop-button btn"
        disabled={disabled}
        aria-label={label ? `${choose} (${label})` : undefined}
        aria-describedby={describedBy}
        onClick={() => input.current?.click()}
      >{choose}</button>
      <span class="file-drop-names muted" role="status" dir="auto">{names}</span>
    </div>
  );
}
