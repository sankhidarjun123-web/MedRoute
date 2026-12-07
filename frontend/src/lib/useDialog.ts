import { useEffect, useRef, type RefObject } from 'react'

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Makes a pop-up behave like a dialog should for someone using the keyboard:
 * focus moves into it when it opens, Tab stays inside it, Escape closes it, and
 * focus goes back to whatever opened it afterwards.
 *
 * Returns the ref to put on the dialog's own element.
 */
export function useDialog(
  open: boolean,
  onClose: () => void,
  initialFocus: RefObject<HTMLElement | null>,
): RefObject<HTMLDivElement | null> {
  const container = useRef<HTMLDivElement>(null)
  // The latest onClose, without making the effect below start again on every render.
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })

  useEffect(() => {
    if (!open) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    initialFocus.current?.focus()

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        close.current()
        return
      }
      const dialog = container.current
      if (event.key !== 'Tab' || !dialog) return
      const stops = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)]
      const first = stops[0]
      const last = stops[stops.length - 1]
      if (!first || !last) return
      const outside = !dialog.contains(document.activeElement)
      if (event.shiftKey && (outside || document.activeElement === first)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (outside || document.activeElement === last)) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      opener?.focus()
    }
  }, [open, initialFocus])

  return container
}
