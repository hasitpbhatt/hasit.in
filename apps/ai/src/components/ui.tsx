import type { ButtonHTMLAttributes, HTMLAttributes, InputHTMLAttributes, KeyboardEvent as ReactKeyboardEvent, ReactNode, SelectHTMLAttributes } from 'react'
import { createContext, useContext, useEffect, useId, useRef, useState } from 'react'
import { formatCredits, formatExact } from '../lib/format'

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
type ButtonSize = 'sm' | 'md' | 'lg'

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }) {
  const variants: Record<ButtonVariant, string> = {
    primary: 'btn-primary',
    secondary: 'btn-secondary',
    ghost: 'btn-ghost',
    danger: 'btn-danger',
  }
  const sizes: Record<ButtonSize, string> = {
    sm: 'btn-sm',
    md: '',
    lg: 'btn-lg',
  }
  return <button className={`${variants[variant]} ${sizes[size]} ${className}`} {...props} />
}

export function Input({ className = '', ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`input ${className}`} {...props} />
}

export function Card({ className = '', ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={`card ${className}`} {...props} />
}

/** Shared loading placeholder — keeps the spinner copy consistent. */
export function LoadingState({ label = 'Loading…', className = '' }: { label?: string; className?: string }) {
  return <p className={`py-12 text-center text-sm text-muted ${className}`} role="status">{label}</p>
}

/** Shared empty-state block. */
export function EmptyState({ title, children, className = '' }: { title?: string; children?: ReactNode; className?: string }) {
  return (
    <Card className={`p-8 text-center text-sm text-muted ${className}`}>
      {title && <p className="font-medium text-content">{title}</p>}
      {children && <div className="mt-1">{children}</div>}
    </Card>
  )
}

export function CardHeader({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between border-b border-line px-4 py-3">
      <h2 className="text-sm font-semibold tracking-wide text-content uppercase">{title}</h2>
      {action}
    </div>
  )
}

interface SelectOption {
  value: string
  label: string
  disabled?: boolean
  [key: string]: unknown
}

interface SelectProps<T extends SelectOption> extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'children'> {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  options: readonly T[]
  renderOption?: (opt: T) => ReactNode
  disabled?: boolean
}

export function Select<T extends SelectOption>({
  value,
  onChange,
  placeholder,
  options,
  renderOption,
  disabled,
  className = '',
  ...props
}: SelectProps<T>) {
  return (
    <div className="relative">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className={`input appearance-none pr-10 ${className}`}
        {...props}
      >
        {placeholder && <option value="" disabled>{placeholder}</option>}
        {options.map((opt) => (
          <option key={opt.value} value={opt.value} disabled={opt.disabled}>
            {renderOption ? renderOption(opt) : opt.label}
          </option>
        ))}
      </select>
      <div className="absolute inset-y-0 right-0 flex items-center pr-2 pointer-events-none text-muted">
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </div>
    </div>
  )
}

/** Mono credit amount with optional semantic tone. */
export function Credits({
  value,
  tone = 'neutral',
  exact = false,
  className = '',
}: {
  value: number
  tone?: 'neutral' | 'gain' | 'loss' | 'warn'
  exact?: boolean
  className?: string
}) {
  const tones = {
    neutral: 'text-content',
    gain: 'text-gain',
    loss: 'text-loss',
    warn: 'text-warn',
  }
  const text = exact ? formatExact(value) : formatCredits(value)
  return <span className={`num ${tones[tone]} ${className}`}>{text}</span>
}

export function StatusBadge({
  status,
  children,
}: {
  status: 'ready' | 'partial' | 'done' | 'locked'
  children: ReactNode
}) {
  const colors = {
    ready: 'text-gain-text',
    partial: 'text-warn-text',
    done: 'text-muted',
    locked: 'text-muted',
  }
  return (
    <span className={`flex items-center gap-1.5 text-xs font-medium ${colors[status]}`}>
      <span className="w-2 h-2 rounded-full bg-current" aria-hidden="true" />
      {children}
    </span>
  )
}

export interface TabsProps {
  value: string
  onValueChange: (value: string) => void
  className?: string
  children: ReactNode
}

export interface TabsListProps {
  className?: string
  'aria-label'?: string
  children: ReactNode
}

export interface TabsTriggerProps {
  value: string
  className?: string
  children: ReactNode
  disabled?: boolean
}

export interface TabsContentProps {
  value: string
  className?: string
  children: ReactNode
}

export function Tabs({ value, onValueChange, className = '', children }: TabsProps) {
  const baseId = useId()
  const ctx = { value, onValueChange, baseId }
  return (
    <TabsContext.Provider value={ctx}>
      <div className={className}>{children}</div>
    </TabsContext.Provider>
  )
}

const TabsContext = createContext<{ value: string; onValueChange: (value: string) => void; baseId: string } | null>(null)

export function TabsList({ className = '', 'aria-label': ariaLabel, children }: TabsListProps) {
  return <div className={className} role="tablist" aria-label={ariaLabel}>{children}</div>
}

export function TabsTrigger({ value, className = '', children, disabled }: TabsTriggerProps) {
  const ctx = useContext(TabsContext)
  const handleClick = () => {
    if (!disabled && ctx) {
      ctx.onValueChange(value)
    }
  }
  const handleKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (!ctx || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    const list = e.currentTarget.closest('[role="tablist"]')
    const tabs = Array.from(list?.querySelectorAll<HTMLButtonElement>('[role="tab"]:not([aria-disabled="true"])') ?? [])
    if (tabs.length === 0) return
    const index = tabs.indexOf(e.currentTarget)
    const nextIndex = e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? tabs.length - 1
        : e.key === 'ArrowRight'
          ? (index + 1) % tabs.length
          : (index - 1 + tabs.length) % tabs.length
    tabs[nextIndex].focus()
    tabs[nextIndex].click()
  }
  const isActive = ctx?.value === value
  return (
    <button
      id={ctx ? `${ctx.baseId}-tab-${value}` : undefined}
      role="tab"
      aria-selected={isActive}
      aria-controls={ctx ? `${ctx.baseId}-panel-${value}` : undefined}
      aria-disabled={disabled}
      tabIndex={isActive ? 0 : -1}
      className={`flex-1 min-h-[44px] px-3 py-2 text-sm font-medium rounded-md transition-colors focus:outline-none focus:ring-2 focus:ring-accent ${disabled ? 'opacity-50 pointer-events-none' : ''} ${isActive ? 'bg-accent text-accent-fg' : ''} ${className}`}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
    >
      {children}
    </button>
  )
}

export function TabsContent({ value, className = '', children }: TabsContentProps) {
  const ctx = useContext(TabsContext)
  const isActive = ctx?.value === value
  if (!isActive) return null
  return (
    <div
      id={ctx ? `${ctx.baseId}-panel-${value}` : undefined}
      aria-labelledby={ctx ? `${ctx.baseId}-tab-${value}` : undefined}
      className={className}
      role="tabpanel"
    >
      {children}
    </div>
  )
}

/** Toast notification types */
type ToastType = 'success' | 'error' | 'warning' | 'info'

interface Toast {
  id: string
  type: ToastType
  title: string
  message?: string
  duration?: number
}

interface ToastContextValue {
  toasts: Toast[]
  addToast: (toast: Omit<Toast, 'id'>) => string
  removeToast: (id: string) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

/** ToastProvider — wraps app to provide toast context */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])

  const addToast = (toast: Omit<Toast, 'id'>) => {
    const id = Math.random().toString(36).slice(2, 9)
    const newToast = { ...toast, id, duration: toast.duration ?? 4000 }
    setToasts((prev) => [...prev, newToast])
    if (newToast.duration && newToast.duration > 0) {
      setTimeout(() => removeToast(id), newToast.duration)
    }
    return id
  }

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }

  return (
    <ToastContext.Provider value={{ toasts, addToast, removeToast }}>
      {children}
      <ToastContainer toasts={toasts} onRemove={removeToast} />
    </ToastContext.Provider>
  )
}

/** Hook to access toast context */
export function useToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used within ToastProvider')
  return ctx
}

/** Individual toast component */
function ToastItem({ toast, onRemove }: { toast: Toast; onRemove: (id: string) => void }) {
  const typeStyles: Record<ToastType, string> = {
    success: 'border-gain/30 bg-gain/10',
    error: 'border-loss/30 bg-loss/10',
    warning: 'border-warn/30 bg-warn/10',
    info: 'border-accent/30 bg-accent/10',
  }
  const iconStyles: Record<ToastType, string> = {
    success: 'text-gain',
    error: 'text-loss',
    warning: 'text-warn',
    info: 'text-accent',
  }
  const icons: Record<ToastType, ReactNode> = {
    success: <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>,
    error: <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>,
    warning: <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>,
    info: <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>,
  }

  return (
    <div className={`flex items-start gap-3 p-4 rounded-lg border animate-slide-up ${typeStyles[toast.type]}`} role="alert">
      <div className={`flex-shrink-0 ${iconStyles[toast.type]}`}>{icons[toast.type]}</div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-content">{toast.title}</p>
        {toast.message && <p className="mt-0.5 text-sm text-muted">{toast.message}</p>}
      </div>
      <button
        onClick={() => onRemove(toast.id)}
        className="flex min-h-[44px] min-w-[44px] flex-shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-2 hover:text-content"
        aria-label="Dismiss"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
      </button>
    </div>
  )
}

/** Toast container — renders all active toasts */
function ToastContainer({ toasts, onRemove }: { toasts: Toast[]; onRemove: (id: string) => void }) {
  if (toasts.length === 0) return null
  return (
    <div className="toast-container flex flex-col gap-2 pointer-events-none">
      {toasts.map((toast) => (
        <div key={toast.id} className="pointer-events-auto">
          <ToastItem toast={toast} onRemove={onRemove} />
        </div>
      ))}
    </div>
  )
}

/** ConfirmModal — accessible replacement for window.confirm() */
export function ConfirmModal({
  isOpen,
  onClose,
  onConfirm,
  title,
  message,
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  variant = 'danger',
  loading = false,
  confirmDisabled = false,
  children,
}: {
  isOpen: boolean
  onClose: () => void
  onConfirm: () => void
  title: string
  message: string
  confirmText?: string
  cancelText?: string
  variant?: 'danger' | 'primary'
  loading?: boolean
  confirmDisabled?: boolean
  children?: ReactNode
}) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const titleId = useId()
  const hasChildren = children !== undefined

  useEffect(() => {
    if (!isOpen) {
      if (previousFocusRef.current) {
        previousFocusRef.current.focus()
        previousFocusRef.current = null
      }
      return
    }

    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (hasChildren) {
      const firstField = dialogRef.current?.querySelector<HTMLElement>(
        'input:not([disabled]), textarea:not([disabled]), select:not([disabled])',
      )
      ;(firstField ?? cancelRef.current)?.focus()
    } else {
      cancelRef.current?.focus()
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
        return
      }
      if (e.key !== 'Tab' || !dialogRef.current) return
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null)
      if (focusable.length === 0) {
        e.preventDefault()
        dialogRef.current.focus()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [isOpen, onClose, hasChildren])

  if (!isOpen) return null

  return (
    <div className="modal-overlay animate-slide-up" onClick={onClose} role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal-content bg-surface rounded-xl border border-line animate-slide-up outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b border-line">
          <h2 id={titleId} className="text-lg font-semibold text-content">{title}</h2>
        </div>
        <div className="p-4">
          <p className="text-sm text-muted">{message}</p>
          {children}
        </div>
        <div className="flex items-center justify-end gap-2 p-4 border-t border-line">
          <button
            ref={cancelRef}
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            disabled={loading}
          >
            {cancelText}
          </button>
          <button
            type="button"
            className={variant === 'danger' ? 'btn btn-danger btn-sm' : 'btn btn-primary btn-sm'}
            onClick={onConfirm}
            disabled={loading || confirmDisabled}
          >
            {loading ? '…' : confirmText}
          </button>
        </div>
      </div>
    </div>
  )
}

/** Hook for programmatic confirm dialogs */
export function useConfirm() {
  const [state, setState] = useState<{
    isOpen: boolean
    title: string
    message: string
    onConfirm: () => void
    variant: 'danger' | 'primary'
    confirmText: string
    cancelText: string
    loading: boolean
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
    variant: 'danger',
    confirmText: 'Confirm',
    cancelText: 'Cancel',
    loading: false,
  })

  const confirm = (options: {
    title: string
    message: string
    onConfirm: () => void
    variant?: 'danger' | 'primary'
    confirmText?: string
    cancelText?: string
  }) => {
    setState({
      isOpen: true,
      title: options.title,
      message: options.message,
      onConfirm: options.onConfirm,
      variant: options.variant ?? 'danger',
      confirmText: options.confirmText ?? 'Confirm',
      cancelText: options.cancelText ?? 'Cancel',
      loading: false,
    })
  }

  const handleConfirm = () => {
    setState((prev) => ({ ...prev, loading: true }))
    state.onConfirm()
    setState((prev) => ({ ...prev, isOpen: false, loading: false }))
  }

  const handleCancel = () => {
    setState((prev) => ({ ...prev, isOpen: false }))
  }

  return {
    confirm,
    ConfirmModal: (
      <ConfirmModal
        isOpen={state.isOpen}
        onClose={handleCancel}
        onConfirm={handleConfirm}
        title={state.title}
        message={state.message}
        confirmText={state.confirmText}
        cancelText={state.cancelText}
        variant={state.variant}
        loading={state.loading}
      />
    ),
  }
}

export { MetricCard, FilterChipBar, VirtualizedTable, SparklinePlus, StreakHero } from './Primitives'
export type { MetricCardProps, FilterChip, FilterChipBarProps, ColumnDef, VirtualizedTableProps, SparklinePlusProps, StreakHeroProps } from './Primitives'

/** Google AdSense Ad Slot component. Use responsively. */
interface AdSlotProps {
  /** AdSense slot ID from your AdSense account. Omit for auto-ads mode. */
  slot?: string
  /** Ad format: 'auto' for responsive, or specific dimensions like '728x90' */
  format?: 'auto' | 'horizontal' | 'vertical' | 'rectangle' | 'square'
  /** Custom CSS class */
  className?: string
  /** Inline style for the container */
  style?: React.CSSProperties
}

const AD_CLIENT = 'ca-pub-7046934020222763'

export function AdSlot({ slot, format = 'auto', className = '', style }: AdSlotProps) {
  const adRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const adElement = adRef.current
    if (!adElement) return

    // Push the ad slot to the adsbygoogle queue
    const pushAd = () => {
      if (typeof window !== 'undefined' && (window as any).adsbygoogle) {
        try {
          (window as any).adsbygoogle.push({})
        } catch (e) {
          console.warn('AdSense push failed:', e)
        }
      }
    }

    // If adsbygoogle is already loaded, push immediately
    if (typeof window !== 'undefined' && (window as any).adsbygoogle) {
      pushAd()
    } else {
      // Otherwise wait for the script to load
      const checkInterval = setInterval(() => {
        if (typeof window !== 'undefined' && (window as any).adsbygoogle) {
          clearInterval(checkInterval)
          pushAd()
        }
      }, 100)

      // Timeout after 10 seconds
      const timeout = setTimeout(() => clearInterval(checkInterval), 10000)

      return () => {
        clearInterval(checkInterval)
        clearTimeout(timeout)
      }
    }
  }, [slot])

  const getAdStyle = () => {
    const baseStyle: React.CSSProperties = {
      display: 'block',
      ...style,
    }

    switch (format) {
      case 'horizontal':
        return { ...baseStyle, width: '100%', maxWidth: '728px', minHeight: '90px' }
      case 'vertical':
        return { ...baseStyle, width: '160px', minHeight: '600px' }
      case 'rectangle':
        return { ...baseStyle, width: '100%', maxWidth: '336px', minHeight: '280px' }
      case 'square':
        return { ...baseStyle, width: '100%', maxWidth: '300px', minHeight: '250px' }
      case 'auto':
      default:
        return { ...baseStyle, width: '100%', minHeight: '90px' }
    }
  }

  return (
    <div
      ref={adRef}
      className={`adsbygoogle-slot ${className}`}
      style={getAdStyle()}
      data-ad-client={AD_CLIENT}
      {...(slot ? { 'data-ad-slot': slot } : {})}
      data-ad-format={format === 'auto' ? 'auto' : undefined}
      data-full-width-responsive="true"
    >
      <ins
        className="adsbygoogle"
        style={getAdStyle()}
        data-ad-client={AD_CLIENT}
        {...(slot ? { 'data-ad-slot': slot } : {})}
        data-ad-format={format === 'auto' ? 'auto' : undefined}
        data-full-width-responsive="true"
      />
    </div>
  )
}

/** AdSense auto-ads hook - call once in AppShell or root layout */
export function useAdSenseAutoAds() {
  useEffect(() => {
    if (typeof window === 'undefined') return

    const script = document.querySelector('script[data-ad-client]')
    if (script) {
      // Auto-ads script is already loaded via index.html
      return
    }

    // Fallback: inject script if not present (shouldn't happen with index.html)
    const adScript = document.createElement('script')
    adScript.async = true
    adScript.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js'
    adScript.setAttribute('data-ad-client', AD_CLIENT)
    adScript.setAttribute('crossorigin', 'anonymous')
    document.head.appendChild(adScript)
  }, [])
}
