import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

export interface MenuAction {
  label: string;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  run: () => void;
}

export interface MenuRequest {
  x: number;
  y: number;
  trigger: HTMLElement;
  label: string;
  groups: MenuAction[][];
}

export function ContextMenu({ menu, close }: { menu: MenuRequest; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const restoreFocus = () => {
    if (menu.trigger.isConnected) menu.trigger.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    const element = ref.current!;
    element.style.left = Math.max(8, Math.min(menu.x, innerWidth - element.offsetWidth - 8)) + 'px';
    element.style.top = Math.max(8, Math.min(menu.y, innerHeight - element.offsetHeight - 8)) + 'px';
    (element.querySelector<HTMLElement>('[role=menuitem]:not([aria-disabled=true])') ?? element).focus();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !element.contains(event.target)) close();
    };
    const dismiss = () => { restoreFocus(); close(); };
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', dismiss);
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('blur', close);
    };
  }, [menu]);
  return createPortal(<div ref={ref} className="context-menu" role="menu" aria-label={menu.label} tabIndex={-1}
    onContextMenu={event => event.preventDefault()}
    onKeyDown={event => {
      if (event.key === 'Escape' || event.key === 'Tab') {
        if (event.key === 'Escape') event.preventDefault();
        restoreFocus();
        close();
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]:not([aria-disabled=true])')];
      if (!items.length) return;
      const current = items.indexOf(document.activeElement as HTMLElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 :
        (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next].focus();
    }}>
    {menu.groups.filter(group => group.length).map((group, index) => <div key={index} className="context-menu-group" role="group">
      {group.map(action => <button key={action.label} type="button" role="menuitem" tabIndex={-1}
        aria-disabled={action.disabled || undefined} className={'text-button' + (action.danger ? ' danger' : '')}
        onClick={() => {
          if (action.disabled) return;
          restoreFocus();
          close();
          action.run();
        }}><span>{action.label}</span>{action.shortcut && <kbd>{action.shortcut}</kbd>}</button>)}
    </div>)}
  </div>, document.body);
}
