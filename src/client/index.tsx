/**
 * dsh-opencodelike — client half.
 *
 * OpenCode-style mode switcher occupying the composer's named
 * `conversation.input.plan` seat (the tool-row spot right beside the
 * access-mode control), shadowing the stock ui-plan chip at priority -1:
 * - A compact Build/Plan text chip shows the effective mode (folded from the
 *   host-computed `plan` projection, never client optimism) and a click
 *   toggles through the `/plan` command channel. Plan renders orange-yellow,
 *   Build renders blue.
 * - The composer card is wrapped in a text-free colored ring driven by the
 *   same mode color (a CSS variable + one injected stylesheet): the ring is
 *   the ambient mode signal, the chip is the explicit label.
 * - A capture-phase Tab listener toggles from anywhere on the focused page:
 *   the composer card always; elsewhere anywhere except dialogs, composer
 *   takeover panels, and non-composer text-editable fields (those keep Tab's
 *   native semantics). Shift/Ctrl/Alt/Meta never toggle. The listener is
 *   stable — all state rides refs.
 * - Every toggle hands focus to the composer textarea, so the user can start
 *   typing the next message immediately.
 * - The `/plan` command rows are hidden from the conversation via a keyed
 *   empty renderer on `conversation.chat.commandview`; the durable
 *   `command/run` + `command/done` log records the lifecycle regardless.
 */

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { ClientContext, SessionId } from '@deepseek-ai/dsh-client-runtime/client'
// Type-only: slot registry types and the SlotMap merge (the input.plan seat).
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls the ui-conversation SlotMap merge (input.plan + chat.commandview).
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the generated Remote API merge (ctx.remote.commands).
import type {} from '@deepseek-ai/dsh-api-remotes/client'
// Type-only: the `plan` SessionProjectionMap merge and its projection type.
import type {} from '@deepseek-ai/dsh-plan-mode/client'
import type { PlanProjection } from '@deepseek-ai/dsh-plan-mode/client'

/** Mode colors: plan orange-yellow, build blue (the ring and the chip share them). */
const PLAN_COLOR = '#d9b45b'
const BUILD_COLOR = '#5b9df0'

/** The composer-card DOM marker the resident InputBar paints. */
const COMPOSER_CARD = '[data-composer-card]'

/** Regions that keep Tab's native semantics: dialogs and composer takeover panels. */
const TAKEOVER_OR_DIALOG = '[role="dialog"], [data-approval-key], [data-question-key]'

/** Text-editable fields outside the composer keep Tab for editing and focus moves. */
const TEXT_EDITABLE = 'input, textarea, select, [contenteditable="true"]'

/** Plugin stylesheet identity and rules: the composer-card ring follows the
 * mode color, and empty command rows (the /plan toggle noise, emptied by the
 * keyed null renderer) collapse instead of leaving a placeholder shell. */
const RING_STYLE_ID = 'opencodelike:styles'
const RING_CSS = [
  '[data-composer-card]{outline:2px solid var(--oc-mode-color,transparent);outline-offset:-1px}',
  // The keyed null renderer empties the plan command row, but every slot
  // outlet still renders its display:contents anchor, so the row's wrapper
  // keeps its spacing. Hide the whole flow item exactly when the plan
  // commandview outlet is empty — every other command renders a card inside.
  '[data-chat-flow-kind="command"]:has(div[data-slot="conversation.chat.commandview"]:empty){display:none!important}',
].join('\n')

/** `opencode` namespace dictionaries (the mode chip's copy). */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'chip.build.label': 'Build',
  'chip.plan.label': 'Plan',
  'chip.build.title': 'Build 模式 — 点击或按 Tab 切换 Plan（/plan）',
  'chip.plan.title': 'Plan 模式 — 点击或按 Tab 切换 Build（/plan off）',
  'chip.aria': '切换 Plan / Build 模式',
} satisfies Record<string, string>

/** The opencode namespace key union. */
export type OpenCodeKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'chip.build.label': 'Build',
  'chip.plan.label': 'Plan',
  'chip.build.title': 'Build mode — click or press Tab to switch to Plan (/plan)',
  'chip.plan.title': 'Plan mode — click or press Tab to switch to Build (/plan off)',
  'chip.aria': 'Toggle Plan / Build mode',
} satisfies Record<OpenCodeKey, string>

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The opencodelike chip's copy. */
    opencodelike: OpenCodeKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'opencodelike'

/** Injected business face of the composer mode switcher. */
export interface ModeSwitcherInjected {
  /**
   * Enter or leave plan mode through the /plan command channel.
   * @param target - true selects plan mode, false selects build mode.
   * @returns null on admitted execution; a user-visible failure line otherwise.
   */
  setPlanMode: (target: boolean) => Promise<string | null>
}

/** Required services: the seat's slot registry, commands Remote, and locale registry. */
export const inject = ['slots', 'remote', 'remote.commands', 'locale']

/**
 * Client plugin body: register the mode switcher chip, its ring, and the Tab
 * binding on the composer's named plan seat (priority -1 shadows the stock
 * ui-plan chip, which wins the cell as the lowest rank), and hide the `/plan`
 * command rows through the keyed command-view hole.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'opencodelike: dictionaries')

  ctx.slots.inject('conversation.input.plan', () => ctx.slots.register({
    name: 'conversation.input.plan',
    priority: -1,
    locale: NS,
    inject: (sessionId: SessionId): ModeSwitcherInjected => ({
      // Failure strings stay English (error-surface policy: not localized).
      setPlanMode: async (target) => {
        const line = target ? '/plan' : '/plan off'
        const result = await ctx.remote.commands.execute(sessionId, line, [])
        if (!result.ok) return `${result.error.message} (${result.error.code})`
        if (result.value === undefined) return `unknown command: ${line}`
        return null
      },
    }),
  }, ModeSwitcher))

  // Hide the /plan command rows (the toggle noise) from the conversation: a
  // keyed empty renderer for the command name keeps the chat clean while the
  // durable log still records the lifecycle. Steered user messages from a
  // typed `/plan <text>` stay visible — they are user/message records, not
  // command rows.
  ctx.slots.inject('conversation.chat.commandview', () => ctx.slots.register({
    name: 'conversation.chat.commandview',
    key: 'plan',
  }, PlanCommandRow))
}

/** Keyed command-row entry for the plan command: renders nothing. */
function PlanCommandRow(): null {
  return null
}

/** Full mode-switcher props: runtime share (standard kit + locked owner share) & injected face & locale seat. */
export type ModeSwitcherProps =
  PropsRuntime<'conversation.input.plan'> & InjectFace<ModeSwitcherInjected> & PropsLocale<'opencodelike'>

/**
 * OpenCode-style mode switcher: a colored Build/Plan chip in the composer
 * tool row plus a text-free colored ring around the composer card. Renders
 * nothing when the host has no plan projection (plan-mode plugin not
 * composed), which also disables the Tab binding and clears the ring color.
 */
export function ModeSwitcher({ useProjection, useInput, inputActions, locked, setPlanMode, t }: ModeSwitcherProps) {
  const plan = useProjection('plan')
  const input = useInput((snapshot) => snapshot)
  const planRef = useRef<PlanProjection | undefined>(plan)
  const inputRef = useRef(input)
  const lockedRef = useRef(locked)
  const busyRef = useRef(false)
  const aliveRef = useRef(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    planRef.current = plan
  }, [plan])
  useEffect(() => {
    inputRef.current = input
  }, [input])
  useEffect(() => {
    lockedRef.current = locked
  }, [locked])
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  // The ring stylesheet: idempotent per plugin instance, removed on unmount.
  useEffect(() => {
    let tag = document.querySelector<HTMLStyleElement>(`style[data-plugin-css="${RING_STYLE_ID}"]`)
    if (tag === null) {
      tag = document.createElement('style')
      tag.dataset.pluginCss = RING_STYLE_ID
      tag.textContent = RING_CSS
      document.head.appendChild(tag)
    }
    return () => {
      tag?.remove()
    }
  }, [])

  // The ring color: the mode color rides a CSS variable on <html>; the card
  // outline consumes it. No projection clears it (the ring goes transparent).
  useEffect(() => {
    const root = document.documentElement
    const color = plan === undefined
      ? undefined
      : (plan.pending ? !plan.active : plan.active) ? PLAN_COLOR : BUILD_COLOR
    if (color === undefined) root.style.removeProperty('--oc-mode-color')
    else root.style.setProperty('--oc-mode-color', color)
    return () => {
      root.style.removeProperty('--oc-mode-color')
    }
  }, [plan])

  const toggle = (): void => {
    const current = planRef.current
    if (current === undefined || busyRef.current) return
    const target = current.pending ? !current.active : current.active
    busyRef.current = true
    setBusy(true)
    setError(null)
    void setPlanMode(!target).then((failure) => {
      if (!aliveRef.current) return
      busyRef.current = false
      setBusy(false)
      setError(failure)
    }, (reason: unknown) => {
      if (!aliveRef.current) return
      busyRef.current = false
      setBusy(false)
      setError(reason instanceof Error ? reason.message : String(reason))
    })
    // The toggle's whole point is typing next: hand focus to the composer
    // textarea immediately (a no-op when it is disabled/readOnly or absent).
    document.querySelector<HTMLTextAreaElement>(`${COMPOSER_CARD} textarea`)?.focus()
  }

  // Plain Tab toggles modes from anywhere on the focused page (OpenCode
  // behavior): inside the composer card always; elsewhere only when the
  // target is not a dialog, a takeover panel, or a text-editable field —
  // those keep Tab's native semantics. Capture phase runs before the
  // textarea's own keydown handling; the listener never re-binds — all
  // state rides the refs above.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Tab') return
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
      const target = event.target
      if (!(target instanceof HTMLElement)) return
      if (lockedRef.current || planRef.current === undefined) return
      if (target.closest(COMPOSER_CARD) !== null) {
        event.preventDefault()
        event.stopPropagation()
        toggle()
        return
      }
      if (target.closest(TAKEOVER_OR_DIALOG) !== null) return
      if (target.closest(TEXT_EDITABLE) !== null) return
      event.preventDefault()
      event.stopPropagation()
      toggle()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [])

  // Right-click paste (OpenCode desktop behavior): right-clicking the composer
  // textarea or its backdrop inserts the clipboard text at the caret instead
  // of opening the native menu. Toolbar controls keep the native menu; a
  // failed clipboard read falls back to the legacy paste path after focusing
  // the textarea. The input machine's diff scan recovers the edit range.
  useEffect(() => {
    const onContextMenu = (event: MouseEvent): void => {
      const target = event.target
      if (!(target instanceof HTMLElement)) return
      if (target.closest(COMPOSER_CARD) === null) return
      if (target.closest('textarea') === null && target.closest('[data-input-backdrop]') === null) return
      event.preventDefault()
      event.stopPropagation()
      const read = typeof navigator.clipboard?.readText === 'function'
        ? navigator.clipboard.readText().catch(() => '')
        : Promise.resolve('')
      void read.then((text) => {
        if (!aliveRef.current) return
        if (text !== '') {
          const snapshot = inputRef.current
          const draft = snapshot.draft
          const ta = document.querySelector<HTMLTextAreaElement>(`${COMPOSER_CARD} textarea`)
          const start = ta !== null && typeof ta.selectionStart === 'number' ? ta.selectionStart : draft.length
          const end = ta !== null && typeof ta.selectionEnd === 'number' ? ta.selectionEnd : start
          inputActions.setDraft(draft.slice(0, start) + text + draft.slice(end))
          return
        }
        const ta = document.querySelector<HTMLTextAreaElement>(`${COMPOSER_CARD} textarea`)
        if (ta !== null) {
          ta.focus()
          try { document.execCommand('paste') } catch { /* clipboard unavailable */ }
        }
      })
    }
    window.addEventListener('contextmenu', onContextMenu, true)
    return () => {
      window.removeEventListener('contextmenu', onContextMenu, true)
    }
  }, [])

  if (plan === undefined) return null

  const target = plan.pending ? !plan.active : plan.active
  const modeColor = target ? PLAN_COLOR : BUILD_COLOR
  const chip: CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    height: 24,
    padding: '0 10px',
    borderRadius: 6,
    border: '1px solid',
    borderColor: target ? 'rgba(217, 180, 91, 0.55)' : 'rgba(91, 157, 240, 0.55)',
    background: target ? 'rgba(217, 180, 91, 0.12)' : 'rgba(91, 157, 240, 0.10)',
    color: modeColor,
    fontSize: 12,
    lineHeight: 1,
    cursor: 'pointer',
    fontFamily: 'inherit',
    whiteSpace: 'nowrap',
  }
  return (
    <button
      type="button"
      style={chip}
      disabled={locked || busy}
      aria-label={t('chip.aria')}
      title={t(target ? 'chip.plan.title' : 'chip.build.title')}
      onClick={toggle}
    >
      {t(target ? 'chip.plan.label' : 'chip.build.label')}
      {error !== null && (
        <span style={{ color: '#e06c75', fontWeight: 600 }} title={error} aria-hidden>
          !
        </span>
      )}
    </button>
  )
}
