import { h, type ComponentType } from 'preact';
import { AddSection } from './add/AddSection';
import { AccountsSection } from './accounts/AccountsSection';
import { TrashSection } from './trash/TrashSection';
import { BackupSection } from './backup/BackupSection';
import { LockSection } from './lock/LockSection';
import { SettingsSection } from './settings/SettingsSection';
import { PermissionsSection } from './permissions/PermissionsSection';
import { ResetSection } from './reset/ResetSection';
import { useT } from '../shared/use-t';

export type SectionId = 'add' | 'accounts' | 'backup' | 'security' | 'settings';

export type SubId =
  | 'list' | 'trash'
  | 'export' | 'import' | 'snapshots' | 'advanced'
  | 'lock' | 'access' | 'permissions'
  | 'display' | 'input' | 'sync' | 'about';

export type Sub = { id: SubId; titleKey: string; component: ComponentType };

export type Section = {
  id: SectionId;
  titleKey: string;
  // 하위 칸이 없으면 component 하나를 그린다.
  component?: ComponentType;
  subs?: Sub[];
};

// 백업·복원 › 고급: 원본 사본과 그 아래 위험 구역(초기화)
function BackupAdvanced() {
  const t = useT();
  return h('div', null,
    h(BackupSection, { part: 'advanced' }),
    h('section', { class: 'danger-zone', 'data-role': 'danger-zone' },
      h('h2', null, t('common.dangerZone')),
      h(ResetSection, null)));
}

// 백업·복원 › 가져오기·비교: 백업 파일 가져오기(추가 영역의 파일 칸)와 대조
function BackupImport() {
  return h('div', null,
    h(AddSection, { fileOnly: true }),
    h(BackupSection, { part: 'import' }));
}

export const sections: Section[] = [
  { id: 'add', titleKey: 'section.add', component: AddSection },
  { id: 'accounts', titleKey: 'section.accounts', subs: [
    { id: 'list', titleKey: 'sub.accounts.list', component: AccountsSection },
    { id: 'trash', titleKey: 'section.trash', component: TrashSection },
  ] },
  { id: 'backup', titleKey: 'section.backup', subs: [
    { id: 'export', titleKey: 'sub.backup.export', component: () => h(BackupSection, { part: 'export' }) },
    { id: 'import', titleKey: 'sub.backup.import', component: BackupImport },
    { id: 'snapshots', titleKey: 'sub.backup.snapshots', component: () => h(BackupSection, { part: 'snapshots' }) },
    { id: 'advanced', titleKey: 'sub.backup.advanced', component: BackupAdvanced },
  ] },
  { id: 'security', titleKey: 'section.security', subs: [
    { id: 'lock', titleKey: 'sub.security.lock', component: () => h(LockSection, { part: 'lock' }) },
    { id: 'access', titleKey: 'sub.security.access', component: () => h(LockSection, { part: 'access' }) },
    { id: 'permissions', titleKey: 'section.permissions', component: PermissionsSection },
  ] },
  { id: 'settings', titleKey: 'section.settings', subs: [
    { id: 'display', titleKey: 'settings.display.title', component: () => h(SettingsSection, { part: 'display' }) },
    { id: 'input', titleKey: 'sub.settings.input', component: () => h(SettingsSection, { part: 'input' }) },
    { id: 'sync', titleKey: 'settings.sync.title', component: () => h(SettingsSection, { part: 'sync' }) },
    { id: 'about', titleKey: 'sub.settings.about', component: () => h(SettingsSection, { part: 'about' }) },
  ] },
];

// 관리자가 백업을 껐을 때 남기는 백업·복원 하위 칸(파일 가져오기와 초기화)
export const NO_BACKUP_SUBS: SubId[] = ['import', 'advanced'];

export function visibleSubs(section: Section, noBackup: boolean): Sub[] {
  const subs = section.subs ?? [];
  return section.id === 'backup' && noBackup ? subs.filter((s) => NO_BACKUP_SUBS.includes(s.id)) : subs;
}

// 1.0.5 까지의 주소. 업데이트 안내·문서·사이트 가이드가 쓸 수 있어 새 위치로 넘긴다.
const LEGACY = new Map<string, string>(Object.entries({
  trash: 'accounts/trash',
  reset: 'backup/advanced',
  lock: 'security/lock',
  permissions: 'security/permissions',
}));

export type Route = { section: SectionId; sub?: SubId };

// '#backup/import' 같은 주소를 영역·하위 칸으로 읽는다. 모르는 하위 칸은 버리고, 모르는 영역이면 null.
export function matchRoute(hash: string): Route | null {
  const raw = hash.replace(/^#/, '');
  const [id, subId] = (LEGACY.get(raw) ?? raw).split('/');
  const section = sections.find((s) => s.id === id);
  if (!section) return null;
  const sub = section.subs?.find((s) => s.id === subId)?.id;
  return sub ? { section: section.id, sub } : { section: section.id };
}

export function parseRoute(hash: string): Route {
  return matchRoute(hash) ?? { section: sections[0].id };
}

export function routeHash({ section, sub }: Route): string {
  return sub ? `#${section}/${sub}` : `#${section}`;
}
