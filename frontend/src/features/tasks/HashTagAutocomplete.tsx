import { useI18n } from '../../i18n';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FocusEvent, KeyboardEvent, ReactNode, SyntheticEvent } from 'react';
import { Plus } from 'lucide-react';
import { resolveTagColor } from '../../utils/colorUtils';

export interface HashTagOption { id: string; label: string; color: string | null }
export interface HashTagToken { start: number; end: number; query: string }
type Field = HTMLInputElement | HTMLTextAreaElement;
type Item = { kind: 'tag'; tag: HashTagOption } | { kind: 'create'; name: string };

const TOKEN = /(^|\s)#([^\s#]*)$/;
const MAX_TAGS = 8;
const bare = (label: string) => label.replace(/^#+/, '');

const MIRROR_STYLES = ['box-sizing', 'width', 'overflow-x', 'overflow-y', 'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'font-style', 'font-variant', 'font-weight', 'font-stretch', 'font-size', 'font-family', 'line-height', 'text-align', 'text-transform', 'text-indent', 'letter-spacing', 'word-spacing', 'tab-size'];

/** Caret box relative to the field's own border box (minus its scroll), measured with a hidden mirror element that copies the field's text metrics. */
export function measureCaret(el: Field, position: number): { left: number; top: number; height: number } {
  const computed = window.getComputedStyle(el);
  const multiline = el instanceof HTMLTextAreaElement;
  const mirror = document.createElement('div');
  for (const name of MIRROR_STYLES) mirror.style.setProperty(name, computed.getPropertyValue(name));
  mirror.style.position = 'absolute';
  mirror.style.visibility = 'hidden';
  mirror.style.top = '0';
  mirror.style.left = '-9999px';
  mirror.style.height = 'auto';
  mirror.style.overflow = 'hidden';
  mirror.style.whiteSpace = multiline ? 'pre-wrap' : 'pre';
  mirror.style.overflowWrap = multiline ? 'break-word' : 'normal';
  mirror.textContent = el.value.slice(0, position);
  const marker = document.createElement('span');
  marker.textContent = el.value.slice(position, position + 1) || '.';
  mirror.appendChild(marker);
  document.body.appendChild(mirror);
  const fontSize = parseFloat(computed.fontSize) || 14;
  const height = parseFloat(computed.lineHeight) || fontSize * 1.4;
  const left = marker.offsetLeft + (parseFloat(computed.borderLeftWidth) || 0) - el.scrollLeft;
  const top = marker.offsetTop + (parseFloat(computed.borderTopWidth) || 0) - el.scrollTop;
  document.body.removeChild(mirror);
  return { left, top, height };
}

/** The `#query` token ending at the caret: `#` must start the text or follow whitespace, and the query holds no whitespace. */
export function findHashTagToken(text: string, caret: number): HashTagToken | null {
  const match = TOKEN.exec(text.slice(0, caret));
  if (!match) return null;
  const query = match[2] ?? '';
  return { start: caret - query.length - 1, end: caret, query };
}

/** Strips the token from the text, tidying the one space it leaves behind. */
export function removeHashTagToken(text: string, token: HashTagToken): { text: string; caret: number } {
  let before = text.slice(0, token.start);
  let after = text.slice(token.end);
  if (before.endsWith(' ') && (after === '' || /^\s/.test(after))) before = before.slice(0, -1);
  else if (before === '' && after.startsWith(' ')) after = after.slice(1);
  return { text: before + after, caret: before.length };
}

function suggestions(tags: HashTagOption[], query: string): Item[] {
  const needle = query.toLowerCase();
  const hits = tags.filter((tag) => bare(tag.label).toLowerCase().includes(needle));
  const prefixed = hits.filter((tag) => bare(tag.label).toLowerCase().startsWith(needle));
  const items = [...prefixed, ...hits.filter((tag) => !prefixed.includes(tag))]
    .slice(0, MAX_TAGS)
    .map((tag): Item => ({ kind: 'tag', tag }));
  if (query && !tags.some((tag) => bare(tag.label).toLowerCase() === needle)) items.push({ kind: 'create', name: query });
  return items;
}

interface Options {
  value: string;
  tags: HashTagOption[];
  onValueChange: (next: string) => void;
  /** Called with the picked (or new) tag name and the text with `#query` removed. */
  onSelectTag: (name: string, nextValue: string) => void | Promise<void>;
}

/**
 * `#` tag autocomplete. The popover only ever replaces `#query` when an option is explicitly picked;
 * Escape, moving the caret, blurring or typing past a space leaves the text untouched.
 */
export function useHashTagAutocomplete<T extends Field>({ value, tags, onValueChange, onSelectTag }: Options) {
  const { t } = useI18n();
  const ref = useRef<T>(null);
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const found = focused ? findHashTagToken(value, caret) : null;
  const token = found && found.start !== dismissed ? found : null;
  const query = token?.query;
  const items = useMemo(() => (query === undefined ? [] : suggestions(tags, query)), [tags, query]);
  const index = Math.min(active, Math.max(0, items.length - 1));
  const hasToken = found !== null;
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const tokenStart = token?.start;

  // Park the popover right under the `#` caret (w-56 = 224px wide), clamped inside the field's positioned parent.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || tokenStart === undefined) { setPos(null); return; }
    const box = measureCaret(el, tokenStart);
    const parent = el.offsetParent;
    const parentWidth = parent instanceof HTMLElement ? parent.clientWidth : el.offsetLeft + el.offsetWidth;
    const left = Math.max(0, Math.min(el.offsetLeft + box.left, parentWidth - 224));
    setPos({ left, top: el.offsetTop + box.top + box.height + 4 });
  }, [tokenStart, value]);

  useEffect(() => { if (!hasToken) setDismissed(null); }, [hasToken]);
  useEffect(() => { setActive(0); }, [query]);

  const sync = (el: Field) => setCaret(el.selectionStart ?? el.value.length);

  const select = (item: Item) => {
    if (!token) return;
    const name = item.kind === 'tag' ? bare(item.tag.label) : item.name;
    const next = removeHashTagToken(value, token);
    onValueChange(next.text);
    setCaret(next.caret);
    window.requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(next.caret, next.caret);
    });
    void onSelectTag(name, next.text);
  };

  const bind = {
    onFocus: (event: FocusEvent<T>) => { setFocused(true); sync(event.currentTarget); },
    onBlur: () => setFocused(false),
    onChange: (event: ChangeEvent<T>) => { onValueChange(event.target.value); sync(event.target); },
    onSelect: (event: SyntheticEvent<T>) => sync(event.currentTarget),
    onKeyDown: (event: KeyboardEvent<T>) => {
      if (!token || items.length === 0 || event.nativeEvent.isComposing) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        setActive((index + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length);
      } else if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        const item = items[index];
        if (item) select(item);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setDismissed(token.start);
      }
    },
  };

  const popover: ReactNode = token && items.length > 0 ? (
    <div role="listbox" aria-label={t('tasks.tagSuggestions')} style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: '100%' }} className="absolute z-30 w-56 max-w-full rounded-xl border border-[#E6E7EB] bg-[#FFFFFF] p-1 shadow-lg dark:border-[#2E3036] dark:bg-[#1D1E22]">
      {items.map((item, i) => (
        <div
          key={item.kind === 'tag' ? item.tag.id : 'create'}
          role="option"
          aria-selected={i === index}
          onMouseDown={(event) => { event.preventDefault(); select(item); }}
          onMouseEnter={() => setActive(i)}
          className={`flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs transition-colors ${
            item.kind === 'create' ? 'text-[color:var(--accent)]' : 'text-[color:var(--text-primary)]'
          } ${i === index ? 'bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_15%,transparent)]' : ''}`}
        >
          {item.kind === 'tag' ? (
            <>
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: resolveTagColor(item.tag.id, item.tag.color) }} />
              <span className="truncate">{item.tag.label}</span>
            </>
          ) : (
            <>
              <Plus className="h-3 w-3 shrink-0" />
              <span className="truncate">{t('tasks.createNamedTag', { name: item.name })}</span>
            </>
          )}
        </div>
      ))}
    </div>
  ) : null;

  return { ref, bind, popover };
}
