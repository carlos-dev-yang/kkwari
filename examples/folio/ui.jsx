import { createContext, useContext, useEffect, useId, useRef } from 'react'

export const DialogFeedback = createContext(null)

const paths = {
  arrow: 'M3 12h18m-7-7 7 7-7 7',
  right: 'm9 5 7 7-7 7',
  down: 'm5 9 7 7 7-7',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  close: 'M5 5l14 14M19 5 5 19',
  search: 'M10.5 2.5a8 8 0 1 0 0 16 8 8 0 1 0 0-16Zm6 14 5.5 5.5',
  receipt: 'M4 2.5h16v19l-4-2.5-4 2.5L8 19l-4 2.5zM8 8h8m-8 4h3m3 0h2',
  heart: 'M12 21S2 14.6 2 8.5a5.45 5.45 0 0 1 10-3A5.45 5.45 0 0 1 22 8.5C22 14.6 12 21 12 21Z',
  comment:
    'M3 20.5 4.7 16A8.3 8.3 0 0 1 3 11C3 6.3 7 2.8 12 2.8s9 3.5 9 8.3-4 8.4-9 8.4a9.5 9.5 0 0 1-4-.85Z',
  bag: 'M4 7.5h16L21 21H3zM8 10V6a4 4 0 1 1 8 0v4',
  check: 'm4 12 5.5 5.5L20 6.5',
  pause: 'M5.5 4.5H10v15H5.5zm8.5 0h4.5v15H14z',
  play: 'M6 3.8 20 12 6 20.2Z',
  bin: 'M3 6h18M9 6V3h6v3m-9 0 1 15h10l1-15M10 10v7m4-7v7',
  monitor: 'M2 4h20v14H2zM8 22h8m-4-4v4M5 11h2l2-4 4 8 2-4h4',
  clock: 'M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20Zm0 4v6l4 2',
  box: 'M2 7 12 2l10 5-10 5Zm0 0v10l10 5 10-5V7M12 12v10M7 4.5l10 5',
  reset: 'M4 10a8 8 0 1 1 1.5 7M4 4v6h6',
  post: 'M14 4H3v17h17V10M10 11l9-9 3 3-9 9-4 1z',
  more: 'M3 12a1.2 1.2 0 1 0 2.4 0A1.2 1.2 0 1 0 3 12m8 0a1.2 1.2 0 1 0 2.4 0A1.2 1.2 0 1 0 11 12m8 0a1.2 1.2 0 1 0 2.4 0A1.2 1.2 0 1 0 19 12',
}
export function Icon({ name, size = 22, fill = false }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      stroke="currentColor"
      fill={fill ? 'currentColor' : 'none'}
      strokeWidth={fill && name !== 'heart' ? 0 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  )
}
const num = new Intl.NumberFormat('ko-KR')
export const number = (n) => num.format(n)
export const won = (n) => number(n) + '원'
const time = new Intl.DateTimeFormat('ko-KR', {
  hourCycle: 'h23',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})
const date = new Intl.DateTimeFormat('ko-KR', {
  month: 'long',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})
export const stamp = (sec) => time.format(new Date(sec * 1000))
export const calendar = (sec) => date.format(new Date(sec * 1000))

export function Print({ sku, title }) {
  return (
    <span
      className={'art art-' + sku}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    />
  )
}
export function Avatar({ name }) {
  return <span className={'avatar face-' + name} aria-hidden="true" />
}
export function Dialog({ title, children, onClose, wide = false }) {
  const el = useRef(null),
    heading = useId()
  useEffect(() => {
    const node = el.current
    node.showModal()
    return () => node.close()
  }, [])
  return (
    <dialog
      className={wide ? 'wide' : ''}
      aria-labelledby={heading}
      ref={el}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === el.current) onClose()
      }}
    >
      <div className="inner">
        <div className="dialog-head">
          <h2 id={heading}>{title}</h2>
          <button type="button" className="icon" aria-label="닫기" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        {useContext(DialogFeedback)}
        {children}
      </div>
    </dialog>
  )
}
