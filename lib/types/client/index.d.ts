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
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client';
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots';
/** `opencode` namespace dictionaries (the mode chip's copy). */
/** Simplified Chinese dictionary (the key-set source of truth). */
export declare const zh: {
    'chip.build.label': string;
    'chip.plan.label': string;
    'chip.build.title': string;
    'chip.plan.title': string;
    'chip.aria': string;
};
/** The opencode namespace key union. */
export type OpenCodeKey = keyof typeof zh;
/** English dictionary, checked complete against the zh key set. */
export declare const en: {
    'chip.build.label': string;
    'chip.plan.label': string;
    'chip.build.title': string;
    'chip.plan.title': string;
    'chip.aria': string;
};
declare module '@deepseek-ai/dsh-client-ui-slots' {
    interface LocaleNamespaceMap {
        /** The opencodelike chip's copy. */
        opencodelike: OpenCodeKey;
    }
}
/** Injected business face of the composer mode switcher. */
export interface ModeSwitcherInjected {
    /**
     * Enter or leave plan mode through the /plan command channel.
     * @param target - true selects plan mode, false selects build mode.
     * @returns null on admitted execution; a user-visible failure line otherwise.
     */
    setPlanMode: (target: boolean) => Promise<string | null>;
}
/** Required services: the seat's slot registry, commands Remote, and locale registry. */
export declare const inject: string[];
/**
 * Client plugin body: register the mode switcher chip, its ring, and the Tab
 * binding on the composer's named plan seat (priority -1 shadows the stock
 * ui-plan chip, which wins the cell as the lowest rank), and hide the `/plan`
 * command rows through the keyed command-view hole.
 * @param ctx - client root context.
 */
export declare function apply(ctx: ClientContext): void;
/** Full mode-switcher props: runtime share (standard kit + locked owner share) & injected face & locale seat. */
export type ModeSwitcherProps = PropsRuntime<'conversation.input.plan'> & InjectFace<ModeSwitcherInjected> & PropsLocale<'opencodelike'>;
/**
 * OpenCode-style mode switcher: a colored Build/Plan chip in the composer
 * tool row plus a text-free colored ring around the composer card. Renders
 * nothing when the host has no plan projection (plan-mode plugin not
 * composed), which also disables the Tab binding and clears the ring color.
 */
export declare function ModeSwitcher({ useProjection, useInput, inputActions, locked, setPlanMode, t }: ModeSwitcherProps): import("react").JSX.Element | null;
