import clsx from 'clsx'
import { Send, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState, type FormEvent } from 'react'

import { api, errorMessage } from '@/api/client'
import type { ChatTurn } from '@/api/types'
import { useLive } from '@/store/live'

interface AssistantDrawerProps {
  mode: 'gemini' | 'built-in'
}

interface Message extends ChatTurn {
  failed?: boolean
}

const CASE_QUESTIONS = ['Why this hospital?', 'Why not the closest one?', 'Compare the top two', 'What changed on the way?']
const GENERAL_QUESTIONS = ['Which hospitals are busiest?', 'Which hospitals have ICU beds?', 'What cases are active?']
const HISTORY_SENT = 8

/** A side panel for asking questions about the decisions on screen. */
export function AssistantDrawer({ mode }: AssistantDrawerProps) {
  const open = useLive((store) => store.assistantOpen)
  const setOpen = useLive((store) => store.setAssistantOpen)
  const caseId = useLive((store) => store.selectedCaseId)
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [waiting, setWaiting] = useState(false)
  const [suggestions, setSuggestions] = useState<string[] | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const opener = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!open) return
    // Remember what had focus, and hand it back when the drawer closes.
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    input.current?.focus()
    return () => opener.current?.focus()
  }, [open])

  useEffect(() => {
    const list = scroller.current
    if (list) list.scrollTop = list.scrollHeight
  }, [messages, waiting])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, setOpen])

  const ask = async (question: string): Promise<void> => {
    const text = question.trim()
    if (!text || waiting) return
    const history = messages.filter((message) => !message.failed).slice(-HISTORY_SENT)
    setMessages((current) => [...current, { role: 'user', text }])
    setDraft('')
    setWaiting(true)
    try {
      const answer = await api.ask({ message: text, case_id: caseId, history })
      setMessages((current) => [...current, { role: 'assistant', text: answer.reply }])
      setSuggestions(answer.suggestions)
    } catch (error: unknown) {
      setMessages((current) => [...current, { role: 'assistant', text: errorMessage(error), failed: true }])
    } finally {
      setWaiting(false)
    }
  }

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    void ask(draft)
  }

  const chips = suggestions ?? (caseId ? CASE_QUESTIONS : GENERAL_QUESTIONS)

  return (
    <AnimatePresence>
      {open && (
        <motion.aside
          role="dialog"
          aria-label="Ask MedRoute"
          initial={{ x: '100%' }}
          animate={{ x: 0 }}
          exit={{ x: '100%' }}
          transition={{ type: 'tween', duration: 0.22, ease: [0.25, 1, 0.5, 1] }}
          className="fixed top-[3.5rem] right-0 bottom-0 z-[1100] flex w-[25rem] max-w-full flex-col border-l border-line bg-surface shadow-[-18px_0_40px_rgb(27_33_38/0.14)]"
        >
          <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
            <div>
              <h2 className="text-base font-bold">Ask MedRoute</h2>
              <p className="text-xs text-ink-3">
                {mode === 'gemini'
                  ? 'Answers come from Gemini, using only the data on this dashboard.'
                  : 'Built-in answers to common questions. Add a Gemini key for free-form questions.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close the assistant"
              className="grid size-8 shrink-0 place-items-center rounded-control text-ink-3 hover:bg-bg hover:text-ink"
            >
              <X className="size-4" aria-hidden />
            </button>
          </header>

          <div ref={scroller} className="scroll-quiet flex-1 space-y-3 overflow-y-auto px-4 py-4" aria-live="polite">
            {messages.length === 0 && (
              <p className="text-sm text-ink-2">
                {caseId
                  ? `Ask about ${caseId}, or about the hospitals. It reports what the decision engine worked out; it never chooses a hospital itself.`
                  : 'Ask about the hospitals, or select a case to ask why it was routed the way it was.'}
              </p>
            )}
            {messages.map((message, index) => (
              <p
                key={index}
                className={clsx(
                  'max-w-[90%] rounded-control px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap',
                  message.role === 'user' && 'ml-auto bg-inverse text-on-inverse',
                  message.role === 'assistant' && !message.failed && 'bg-bg text-ink',
                  message.failed && 'bg-danger-tint font-semibold text-danger',
                )}
              >
                {message.text}
              </p>
            ))}
            {waiting && <p className="w-fit rounded-control bg-bg px-3 py-2 text-sm text-ink-3">Looking that up…</p>}
          </div>

          <div className="border-t border-line px-4 pt-3 pb-4">
            <div className="mb-2.5 flex flex-wrap gap-1.5">
              {chips.map((question) => (
                <button
                  key={question}
                  type="button"
                  disabled={waiting}
                  onClick={() => void ask(question)}
                  className="h-7 rounded-full border border-line px-2.5 text-xs font-semibold text-ink-2 hover:border-ink-2 hover:text-ink disabled:opacity-50"
                >
                  {question}
                </button>
              ))}
            </div>
            <form onSubmit={submit} className="flex gap-2">
              <input
                ref={input}
                value={draft}
                maxLength={1000}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Ask a question"
                aria-label="Your question"
                className="h-10 min-w-0 flex-1 rounded-control border border-line px-3 text-sm outline-none focus:border-brand focus:shadow-[0_0_0_2px_var(--color-brand-tint)]"
              />
              <button
                type="submit"
                disabled={waiting || draft.trim() === ''}
                aria-label="Send question"
                className="grid size-10 shrink-0 place-items-center rounded-control bg-brand-strong text-white hover:brightness-110 disabled:bg-line disabled:text-ink-3"
              >
                <Send className="size-4" aria-hidden />
              </button>
            </form>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  )
}
