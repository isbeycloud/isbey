import type { CSSProperties } from 'react';

export function sidebarItemStyle(collapsed: boolean, active: boolean): CSSProperties {
  return {
    display: 'flex',
    alignItems: 'center',
    justifyContent: collapsed ? 'center' : 'flex-start',
    gap: '12px',
    width: '100%',
    padding: collapsed ? '10px 0' : '10px 14px',
    borderRadius: 'var(--radius-sm, 6px)',
    border: 'none',
    background: active ? 'var(--primary-light)' : 'transparent',
    color: active ? 'var(--primary)' : 'var(--text-main)',
    fontWeight: active ? 600 : 500,
    fontFamily: 'inherit',
    fontSize: 'var(--fs-base, 13px)',
    cursor: 'pointer',
    textAlign: 'left',
    transition: 'background-color 140ms ease',
    position: 'relative',
  };
}
