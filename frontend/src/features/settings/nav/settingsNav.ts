import {
  GROUP_LABELS, GROUP_ORDER, SECTIONS,
  type SectionGroup, type SectionId, type SectionMeta, type SettingsEnv,
} from '../sections';

export interface SettingsNavState {
  /** Narrow viewport: null means the first-level list. Wide viewport: resolved to a default by resolveSelected. */
  selected: SectionId | null;
  isWide: boolean;
}

export type SettingsNavEvent =
  | { type: 'OPEN'; id: SectionId }
  | { type: 'BACK' }
  | { type: 'VIEWPORT'; isWide: boolean };

export interface BackResult {
  state: SettingsNavState;
  consumed: boolean;
}

export function createNavState(isWide: boolean): SettingsNavState {
  return { selected: null, isWide };
}

export function getVisibleSections(env: SettingsEnv): SectionMeta[] {
  return SECTIONS.filter((section) => section.visible(env));
}

export interface VisibleGroup {
  group: SectionGroup;
  label: string;
  items: SectionMeta[];
}

export function groupSections(sections: SectionMeta[]): VisibleGroup[] {
  return GROUP_ORDER
    .map((group) => ({ group, label: GROUP_LABELS[group], items: sections.filter((section) => section.group === group) }))
    .filter((entry) => entry.items.length > 0);
}

/**
 * Read-layer resolution of the selection: a section that is no longer visible falls back,
 * and a wide viewport always has a selection (first visible section by default).
 */
export function resolveSelected(selected: SectionId | null, visible: readonly SectionMeta[], isWide: boolean): SectionId | null {
  const kept = selected && visible.some((section) => section.id === selected) ? selected : null;
  if (kept) return kept;
  return isWide ? visible[0]?.id ?? null : null;
}

/** Shared by the header back arrow and the hardware back key. */
export function handleBack(state: SettingsNavState, isWide: boolean): BackResult {
  if (isWide) return { state, consumed: false };
  if (state.selected !== null) return { state: { ...state, selected: null }, consumed: true };
  return { state, consumed: false };
}

export function settingsNavReducer(state: SettingsNavState, event: SettingsNavEvent): SettingsNavState {
  switch (event.type) {
    case 'OPEN':
      return state.selected === event.id ? state : { ...state, selected: event.id };
    case 'BACK':
      return handleBack(state, state.isWide).state;
    case 'VIEWPORT':
      return state.isWide === event.isWide ? state : { ...state, isWide: event.isWide };
    default:
      return state;
  }
}
