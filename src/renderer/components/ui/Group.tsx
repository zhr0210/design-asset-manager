import React, { useId } from 'react'
import './group.css'

/** A settings group: related rows on one surface, with an optional plain sentence underneath. */
export function Group({ title, footer, children, ...props }: React.HTMLAttributes<HTMLElement> & { title?: string; footer?: React.ReactNode }) {
  const id = useId()
  return <section {...props} className={'ui-group ' + (props.className ?? '')} aria-labelledby={title && !props['aria-label'] ? id : undefined}>
    {title && <h2 id={id}>{title}</h2>}
    <div className="ui-group-rows">{children}</div>
    {footer && <div className="ui-group-footer">{footer}</div>}
  </section>
}

export function Row({ label, detail, children, icon }: { label: React.ReactNode; detail?: React.ReactNode; children?: React.ReactNode; icon?: React.ReactNode }) {
  return <div className="ui-row">
    {icon && <span className="ui-row-icon" aria-hidden="true">{icon}</span>}
    <div className="ui-row-text"><span>{label}</span>{detail && <small>{detail}</small>}</div>
    {children && <div className="ui-row-value">{children}</div>}
  </div>
}

export function Switch({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange(next: boolean): void; disabled?: boolean }) {
  return <input type="checkbox" role="switch" className="ui-switch" aria-label={label} checked={checked} disabled={disabled}
    onChange={event => onChange(event.target.checked)} />
}
