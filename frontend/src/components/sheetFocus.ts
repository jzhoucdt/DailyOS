import { useLayoutEffect, useRef, type RefObject } from 'react';
const selector = 'button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])';
export function useSheetFocus(panel: RefObject<HTMLElement | null>, active: boolean, onDismiss: () => void, autofocus = true) {
 const dismiss = useRef(onDismiss); dismiss.current = onDismiss;
 useLayoutEffect(() => {
  const node = panel.current; if (!active || !node) return;
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const top = () => Array.from(document.querySelectorAll<HTMLElement>('[data-sheet-dialog]')).filter((item) => !item.closest('[inert]')).sort((a,b)=>Number(a.dataset.sheetDialog)-Number(b.dataset.sheetDialog)).at(-1) === node;
  if (autofocus && !node.contains(previous)) (node.querySelector<HTMLElement>('[data-sheet-autofocus]') ?? node).focus({preventScroll:true});
  const keydown = (e: KeyboardEvent) => {
   if (!top() || e.defaultPrevented) return;
   if (e.key === 'Escape') { e.preventDefault(); dismiss.current(); }
   if (e.key !== 'Tab') return;
   const items = Array.from(node.querySelectorAll<HTMLElement>(selector)).filter((item)=>item.tabIndex>=0&&!item.closest('[inert],[hidden]')&&item.getClientRects().length>0);
   const first=items[0]??node,last=items.at(-1)??node,current=document.activeElement;
   if (!node.contains(current)||current===node||current===(e.shiftKey?first:last)) {e.preventDefault();(e.shiftKey?last:first).focus();}
  };
  document.addEventListener('keydown',keydown);
  return ()=>{document.removeEventListener('keydown',keydown);if(node.contains(document.activeElement)&&previous?.isConnected&&previous!==document.body)previous.focus({preventScroll:true});};
 },[active,autofocus,panel]);
}
