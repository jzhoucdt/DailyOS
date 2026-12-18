import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { haptics } from '../../lib/haptics';
import type { Task } from '../../types/domain';
import { changeRange, clamp, dayMinutes, quarterHour, snap, snapStep, type RangeGesture, type TimeRange, type ZoomTier } from './timeline';

export type TimelineTask = { task: Task; range: TimeRange; label: string; color: string; opacity: number; tag?: string; continuesBefore?: boolean; continuesAfter?: boolean };
export type CalendarRange = TimeRange & { day: number; endDay?: number };
export type Point = { x: number; y: number };
/** Continuous pinch payload: current finger midpoint Y, span ratio vs. pinch start, zoom height captured at pinch start, and the anchor minute under the starting midpoint. */
export type PinchGesture = { clientY: number; ratio: number; startHeight: number; minute: number };
type Bounds = { x: number; y: number; width: number; height: number };
type Drag = { id: number; mode: RangeGesture; origin: CalendarRange; current: CalendarRange; item?: TimelineTask; target: HTMLDivElement; initial: Point; point: Point; offset: number; bounds?: Bounds; scrollTop: number; active: boolean; moved: boolean; lastTick: number; hold: number; downAt: number };
export type Flight = { id: number; item: TimelineTask; origin: CalendarRange; current: CalendarRange; point: Point; bounds: Bounds; phase: 'drag' | 'drop' | 'cancel'; };
type Location = { day: number; minute: number; fold?: TimeRange };
type Options = { viewport: RefObject<HTMLDivElement | null>; tier: ZoomTier; tasks: TimelineTask[][]; locate: (point: Point) => Location; slotBounds: (range: CalendarRange, item: TimelineTask) => Bounds | undefined; expand: (fold: TimeRange) => void; zoomHeight: number; onPinch: (gesture: PinchGesture) => void; onCreate: (range: CalendarRange) => void; onMove: (task: Task, range: CalendarRange, original: CalendarRange) => void; onOpenTask: (id: string) => void; onPage: (direction: number) => void; onSwipeMove?: (dx: number) => void; onSwipeRelease?: (paged: boolean) => void };
/** Touch intent: a quick tap creates a 1h slot, a deliberate long-press (stationary) arms drag-to-create, vertical moves are native scroll, horizontal moves page the calendar. */
const TOUCH_HOLD_MS = 320;
const TAP_MAX_MS = TOUCH_HOLD_MS;
const TAP_SLOP = 10;
const MOUSE_SLOP = 8;
const PEN_SLOP = 16;
const CLICK_SUPPRESSION_MS = 500;
const SWIPE_LOCK_PX = 28;
const SWIPE_RATIO = 1.4;
const isMouseLike = (pointerType: string) => pointerType === 'mouse' || pointerType === 'pen';
const pointerSlop = (pointerType: string) => pointerType === 'mouse' ? MOUSE_SLOP : pointerType === 'pen' ? PEN_SLOP : TAP_SLOP;
const position = (event: PointerEvent) => ({ x: event.clientX, y: event.clientY });
const distance = (a: Point, b: Point) => Math.hypot(a.x-b.x,a.y-b.y);
const equal = (a: CalendarRange,b: CalendarRange) => a.day===b.day&&a.endDay===b.endDay&&a.start===b.start&&a.end===b.end;
const span = (a: Point,b: Point) => Math.max(12,distance(a,b));
const createRange=(origin:CalendarRange,day:number,minute:number,step:number):CalendarRange=>{const anchor=origin.start;const cursor=clamp(snap(minute,step),0,dayMinutes);if(day<origin.day){const start=clamp(cursor,0,dayMinutes-quarterHour);return{day,start,end:Math.max(anchor,quarterHour),endDay:origin.day}}if(day===origin.day){if(cursor>=anchor)return{day:origin.day,start:anchor,end:clamp(Math.max(anchor+quarterHour,cursor),anchor+quarterHour,dayMinutes)};const start=clamp(cursor,0,dayMinutes-quarterHour);return{day:origin.day,start,end:clamp(Math.max(start+quarterHour,anchor),start+quarterHour,dayMinutes)}}return{day:origin.day,start:origin.start,end:clamp(snap(minute,step),0,dayMinutes),endDay:day}};
const nextRange=(current:Drag,where:Location,step:number):CalendarRange=>{if(current.mode==='create')return createRange(current.origin,where.day,where.minute,step);if(current.mode==='move'&&(current.item?.continuesBefore||current.item?.continuesAfter)){const start=clamp(snap(where.minute-current.offset,step),0,dayMinutes-quarterHour);return{day:where.day,start,end:start+current.origin.end-current.origin.start}}return{day:where.day,...changeRange(current.mode,current.origin,where.minute,current.offset,step)}};

export function useTimelineInteraction(options: Options) {
 const [flight,setFlight]=useState<Flight|null>(null); const [creation,setCreation]=useState<{range:CalendarRange;point:Point}|null>(null);
 const latest=useRef(options); latest.current=options; const drag=useRef<Drag|null>(null); const touches=useRef(new Map<number,Point>()); const pinch=useRef<{span:number;height:number;minute:number}|null>(null); const swipe=useRef<{id:number;origin:Point;locked:boolean}|null>(null); const id=useRef(0); const frame=useRef(0);
 const suppressedClick = useRef<{ taskId: string; until: number } | null>(null);
 const suppressTaskClick = useCallback((taskId: string) => {
  suppressedClick.current = { taskId, until: performance.now() + CLICK_SUPPRESSION_MS };
 }, []);
 const handleTaskClick = useCallback((taskId: string) => {
  const suppressed = suppressedClick.current;
  if (suppressed?.taskId === taskId && performance.now() < suppressed.until) return;
  suppressTaskClick(taskId);
  latest.current.onOpenTask(taskId);
 }, [suppressTaskClick]);
 useEffect(()=>()=>{clearTimeout(drag.current?.hold);cancelAnimationFrame(frame.current)},[]);
 const draw=(current:Drag)=>{ if(current.item&&current.bounds)setFlight({id:id.current,item:current.item,origin:current.origin,current:current.current,point:current.point,bounds:{...current.bounds,x:current.bounds.x+current.point.x-current.initial.x,y:current.bounds.y+current.point.y-current.initial.y},phase:'drag'}); else setCreation({range:current.current,point:current.point}); };
 const update=(current:Drag,point:Point)=>{current.point=point;const where=latest.current.locate(point);const valid=where.day>=0&&(current.mode==='move'||current.mode==='create'||where.day===current.origin.day);if(valid){if(where.fold)latest.current.expand(where.fold);const step=current.mode==='create'?quarterHour:snapStep(latest.current.tier);const next=nextRange(current,where,step);if(!equal(next,current.current)){const now=performance.now();if(now-current.lastTick>=40){haptics.fire('tick');current.lastTick=now}current.current=next}}draw(current);return valid};
 const edgeScroll=(current:Drag)=>{let last=performance.now();const tick=(now:number)=>{if(drag.current!==current||!current.active)return;const viewport=latest.current.viewport.current;if(!viewport)return;const rect=viewport.getBoundingClientRect();const top=clamp((rect.top+48-current.point.y)/48,0,1);const bottom=clamp((current.point.y-rect.bottom+48)/48,0,1);const speed=600*(bottom*bottom-top*top);viewport.scrollTop+=speed*Math.min(32,now-last)/1000;last=now;if(speed){current.moved=true;update(current,{x:current.point.x,y:clamp(current.point.y,rect.top+1,rect.bottom-1)});current.point={x:current.point.x,y:current.point.y}}frame.current=requestAnimationFrame(tick)};frame.current=requestAnimationFrame(tick)};
 const finish=useCallback((current:Drag,cancelled:boolean)=>{
  clearTimeout(current.hold);
  cancelAnimationFrame(frame.current);
  drag.current=null;
  current.target.removeAttribute('data-dragging');
  current.target.style.removeProperty('touch-action');
  if(!current.active)return;
  if(current.item){
   suppressTaskClick(current.item.task.id);
   if(!current.moved||equal(current.origin,current.current)){
    setFlight(null);
    return;
   }
  }
  haptics.fire(cancelled?'cancel':'drop');
  if(current.item&&current.bounds){
   const range=cancelled?current.origin:current.current;
   const originBounds={...current.bounds,y:current.bounds.y+current.scrollTop-current.target.scrollTop};
   const bounds=cancelled?originBounds:latest.current.slotBounds(range,current.item)??originBounds;
   setFlight({id:id.current,item:current.item,origin:current.origin,current:range,point:current.point,bounds,phase:cancelled?'cancel':'drop'});
   if(!cancelled)latest.current.onMove(current.item.task,current.current,current.origin);
  }else{
   setCreation(null);
   if(!cancelled){const created=equal(current.current,current.origin)?{...current.current,end:Math.min(dayMinutes,current.current.start+60)}:current.current;latest.current.onCreate(created)}
  }
 },[suppressTaskClick]);
 useEffect(()=>{
  const cancel=(event:KeyboardEvent)=>{
   if(event.key==='Escape'&&drag.current){swipe.current=null;finish(drag.current,true);}
  };
  const handleTouchMove=(event:TouchEvent)=>{
   if((pinch.current||drag.current?.active)&&latest.current.viewport.current?.contains(event.target as Node)&&event.cancelable)event.preventDefault();
  };
  const blur=()=>{const sw=swipe.current;swipe.current=null;if(sw?.locked)latest.current.onSwipeRelease?.(false);if(drag.current)finish(drag.current,true)};
  window.addEventListener('keydown',cancel);
  window.addEventListener('blur',blur);
  window.addEventListener('touchmove',handleTouchMove,{passive:false});
  return ()=>{
   window.removeEventListener('keydown',cancel);
   window.removeEventListener('blur',blur);
   window.removeEventListener('touchmove',handleTouchMove);
  };
 },[finish]);
 const activate=(current:Drag)=>{
  if(drag.current!==current)return;
  clearTimeout(current.hold);
  current.active=true;
  current.lastTick=performance.now();
  id.current++;
  swipe.current=null;
  current.target.dataset.dragging='true';
  current.target.style.touchAction='none';
  try{navigator.vibrate?.(25)}catch{/* Vibration is optional. */}
  try{current.target.setPointerCapture(current.id)}catch{/* Pointer may have been canceled by scrolling. */}
  haptics.fire('lift');
  draw(current);
  edgeScroll(current);
 };
 const onPointerDown=(event:PointerEvent<HTMLDivElement>)=>{if(event.button!==0)return;const point=position(event);if(event.pointerType==='touch'){touches.current.set(event.pointerId,point);if(touches.current.size>1){if(touches.current.size===2){const [a,b]=[...touches.current.values()] as [Point,Point];const where=latest.current.locate({x:(a.x+b.x)/2,y:(a.y+b.y)/2});pinch.current={span:span(a,b),height:latest.current.zoomHeight,minute:where.minute}}else pinch.current=null;if(drag.current)finish(drag.current,true);swipe.current=null;return}}
 if(flight||drag.current||pinch.current)return;
 const target=event.target as HTMLElement;
 const card=target.closest<HTMLElement>('[data-task-id]');
 if(card)suppressedClick.current=null;
 if(event.pointerType==='touch')swipe.current={id:event.pointerId,origin:point,locked:false};
 if(target.closest('[data-fold-control], [data-timeline-header]'))return;
 const where=latest.current.locate(point);
 if(where.day<0||where.fold)return;
 const item=card?latest.current.tasks[where.day]?.find(({task})=>task.id===card.dataset.taskId):undefined;
 const edge=target.closest<HTMLElement>('[data-resize]')?.dataset.resize;
 const mode:RangeGesture=item?(edge==='start'||edge==='end'?edge:'move'):'create';
 const step=snapStep(latest.current.tier);
 const start=clamp(snap(where.minute,mode==='create'?quarterHour:step),0,dayMinutes-quarterHour);
 const origin={day:where.day,...(item?.range??{start,end:Math.min(dayMinutes,start+quarterHour)})};
 const current:Drag={id:event.pointerId,mode,origin,current:origin,item,target:event.currentTarget,initial:point,point,offset:mode==='move'?clamp(where.minute-origin.start,0,origin.end-origin.start):0,bounds:item&&card?(()=>{const r=card.getBoundingClientRect();return{x:r.left,y:r.top,width:r.width,height:r.height}})():undefined,scrollTop:event.currentTarget.scrollTop,active:false,moved:false,lastTick:0,hold:0,downAt:performance.now()};
 drag.current=current;
 current.hold=window.setTimeout(()=>activate(current),event.pointerType==='touch'?TOUCH_HOLD_MS:350);
 };
 const onPointerMove=(event:PointerEvent<HTMLDivElement>)=>{const point=position(event);if(touches.current.has(event.pointerId))touches.current.set(event.pointerId,point);if(pinch.current){if(touches.current.size!==2){pinch.current=null;return}const [a,b]=[...touches.current.values()] as [Point,Point];const ratio=span(a,b)/pinch.current.span;latest.current.onPinch({clientY:(a.y+b.y)/2,ratio,startHeight:pinch.current.height,minute:pinch.current.minute});return}const sw=swipe.current;if(sw&&sw.id===event.pointerId){const sdx=point.x-sw.origin.x,sdy=point.y-sw.origin.y;if(!sw.locked&&Math.abs(sdx)>SWIPE_LOCK_PX&&Math.abs(sdx)>Math.abs(sdy)*SWIPE_RATIO){sw.locked=true;if(drag.current&&!drag.current.active)finish(drag.current,true)}if(sw.locked){latest.current.onSwipeMove?.(sdx);return}}
  const current=drag.current;
  if(!current||current.id!==event.pointerId)return;
  const travel=distance(point,current.initial);
  if(!current.active){
   if(travel<=pointerSlop(event.pointerType))return;
   if(!isMouseLike(event.pointerType)){finish(current,true);return}
   activate(current);
  }
  current.moved ||= travel>2;
  if(current.moved)update(current,point);
 };
 const end=(event:PointerEvent<HTMLDivElement>,cancelled:boolean)=>{touches.current.delete(event.pointerId);if(pinch.current){if(touches.current.size<2)pinch.current=null;return}const pending=swipe.current;if(pending?.id===event.pointerId){swipe.current=null;const dx=event.clientX-pending.origin.x,dy=event.clientY-pending.origin.y;const go=!cancelled&&Math.abs(dx)>=56&&Math.abs(dx)>Math.abs(dy)*SWIPE_RATIO;if(pending.locked||go)latest.current.onSwipeRelease?.(go);if(go){if(drag.current)finish(drag.current,true);latest.current.onPage(dx<0?1:-1);return}if(pending.locked){if(drag.current)finish(drag.current,true);return}}const current=drag.current;if(!current||current.id!==event.pointerId)return;if(current.active){const where=latest.current.locate(position(event));const valid=where.day>=0&&(current.mode==='move'||current.mode==='create'||where.day===current.origin.day);if(valid&&current.moved)update(current,position(event));finish(current,!valid||cancelled);return}
  finish(current,cancelled);
  if(cancelled||distance(position(event),current.initial)>pointerSlop(event.pointerType))return;
  if(current.item){
   if(current.mode==='move')handleTaskClick(current.item.task.id);
  }
  else if(isMouseLike(event.pointerType)||(event.pointerType==='touch'&&performance.now()-current.downAt<=TAP_MAX_MS))latest.current.onCreate({...current.origin,end:Math.min(dayMinutes,current.origin.start+60)});
 };
 const finishFlight=useCallback((flightId:number)=>setFlight(current=>current?.id===flightId?null:current),[]);
 const onPointerLeave=(event:PointerEvent<HTMLDivElement>)=>{
  const current=drag.current;
  if(event.pointerType==='mouse'&&current?.id===event.pointerId&&!current.active)finish(current,true);
 };
 return {flight,creation,finishFlight,handleTaskClick,handlers:{onPointerDown,onPointerMove,onPointerUp:(event:PointerEvent<HTMLDivElement>)=>end(event,false),onPointerCancel:(event:PointerEvent<HTMLDivElement>)=>end(event,true),onLostPointerCapture:(event:PointerEvent<HTMLDivElement>)=>end(event,true),onPointerLeave}};
}
