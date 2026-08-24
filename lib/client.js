window.__ModuleLoader__.load({
	id: "dsh-opencodelike",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		let react_jsx_runtime = require("react/jsx-runtime");
		//#region src/client/index.tsx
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
		/** Mode colors: plan orange-yellow, build blue (the ring and the chip share them). */
		const PLAN_COLOR = "#d9b45b";
		const BUILD_COLOR = "#5b9df0";
		/** The composer-card DOM marker the resident InputBar paints. */
		const COMPOSER_CARD = "[data-composer-card]";
		/** Regions that keep Tab's native semantics: dialogs and composer takeover panels. */
		const TAKEOVER_OR_DIALOG = "[role=\"dialog\"], [data-approval-key], [data-question-key]";
		/** Text-editable fields outside the composer keep Tab for editing and focus moves. */
		const TEXT_EDITABLE = "input, textarea, select, [contenteditable=\"true\"]";
		/** Plugin stylesheet identity and rules: the composer-card ring follows the
		* mode color, and empty command rows (the /plan toggle noise, emptied by the
		* keyed null renderer) collapse instead of leaving a placeholder shell. */
		const RING_STYLE_ID = "opencodelike:styles";
		const RING_CSS = ["[data-composer-card]{outline:2px solid var(--oc-mode-color,transparent);outline-offset:-1px}", "[data-chat-flow-kind=\"command\"]:has(div[data-slot=\"conversation.chat.commandview\"]:empty){display:none!important}"].join("\n");
		/** `opencode` namespace dictionaries (the mode chip's copy). */
		/** Simplified Chinese dictionary (the key-set source of truth). */
		const zh = {
			"chip.build.label": "Build",
			"chip.plan.label": "Plan",
			"chip.build.title": "Build 模式 — 点击或按 Tab 切换 Plan（/plan）",
			"chip.plan.title": "Plan 模式 — 点击或按 Tab 切换 Build（/plan off）",
			"chip.aria": "切换 Plan / Build 模式"
		};
		/** English dictionary, checked complete against the zh key set. */
		const en = {
			"chip.build.label": "Build",
			"chip.plan.label": "Plan",
			"chip.build.title": "Build mode — click or press Tab to switch to Plan (/plan)",
			"chip.plan.title": "Plan mode — click or press Tab to switch to Build (/plan off)",
			"chip.aria": "Toggle Plan / Build mode"
		};
		/** Dictionary namespace owned by this plugin. */
		const NS = "opencodelike";
		/** Required services: the seat's slot registry, commands Remote, and locale registry. */
		const inject = [
			"slots",
			"remote",
			"remote.commands",
			"locale"
		];
		/**
		* Client plugin body: register the mode switcher chip, its ring, and the Tab
		* binding on the composer's named plan seat (priority -1 shadows the stock
		* ui-plan chip, which wins the cell as the lowest rank), and hide the `/plan`
		* command rows through the keyed command-view hole.
		* @param ctx - client root context.
		*/
		function apply(ctx) {
			ctx.effect(() => ctx.locale.register(NS, {
				zh,
				en
			}), "opencodelike: dictionaries");
			ctx.slots.inject("conversation.input.plan", () => ctx.slots.register({
				name: "conversation.input.plan",
				priority: -1,
				locale: NS,
				inject: (sessionId) => ({ setPlanMode: async (target) => {
					const line = target ? "/plan" : "/plan off";
					const result = await ctx.remote.commands.execute(sessionId, line, []);
					if (!result.ok) return `${result.error.message} (${result.error.code})`;
					if (result.value === void 0) return `unknown command: ${line}`;
					return null;
				} })
			}, ModeSwitcher));
			ctx.slots.inject("conversation.chat.commandview", () => ctx.slots.register({
				name: "conversation.chat.commandview",
				key: "plan"
			}, PlanCommandRow));
		}
		/** Keyed command-row entry for the plan command: renders nothing. */
		function PlanCommandRow() {
			return null;
		}
		/**
		* OpenCode-style mode switcher: a colored Build/Plan chip in the composer
		* tool row plus a text-free colored ring around the composer card. Renders
		* nothing when the host has no plan projection (plan-mode plugin not
		* composed), which also disables the Tab binding and clears the ring color.
		*/
		function ModeSwitcher({ useProjection, useInput, inputActions, locked, setPlanMode, t }) {
			const plan = useProjection("plan");
			const input = useInput((snapshot) => snapshot);
			const planRef = (0, react.useRef)(plan);
			const inputRef = (0, react.useRef)(input);
			const lockedRef = (0, react.useRef)(locked);
			const busyRef = (0, react.useRef)(false);
			const aliveRef = (0, react.useRef)(true);
			const [busy, setBusy] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(null);
			(0, react.useEffect)(() => {
				planRef.current = plan;
			}, [plan]);
			(0, react.useEffect)(() => {
				inputRef.current = input;
			}, [input]);
			(0, react.useEffect)(() => {
				lockedRef.current = locked;
			}, [locked]);
			(0, react.useEffect)(() => {
				aliveRef.current = true;
				return () => {
					aliveRef.current = false;
				};
			}, []);
			(0, react.useEffect)(() => {
				let tag = document.querySelector(`style[data-plugin-css="${RING_STYLE_ID}"]`);
				if (tag === null) {
					tag = document.createElement("style");
					tag.dataset.pluginCss = RING_STYLE_ID;
					tag.textContent = RING_CSS;
					document.head.appendChild(tag);
				}
				return () => {
					tag?.remove();
				};
			}, []);
			(0, react.useEffect)(() => {
				const root = document.documentElement;
				const color = plan === void 0 ? void 0 : (plan.pending ? !plan.active : plan.active) ? PLAN_COLOR : BUILD_COLOR;
				if (color === void 0) root.style.removeProperty("--oc-mode-color");
				else root.style.setProperty("--oc-mode-color", color);
				return () => {
					root.style.removeProperty("--oc-mode-color");
				};
			}, [plan]);
			const toggle = () => {
				const current = planRef.current;
				if (current === void 0 || busyRef.current) return;
				const target = current.pending ? !current.active : current.active;
				busyRef.current = true;
				setBusy(true);
				setError(null);
				setPlanMode(!target).then((failure) => {
					if (!aliveRef.current) return;
					busyRef.current = false;
					setBusy(false);
					setError(failure);
				}, (reason) => {
					if (!aliveRef.current) return;
					busyRef.current = false;
					setBusy(false);
					setError(reason instanceof Error ? reason.message : String(reason));
				});
				document.querySelector(`${COMPOSER_CARD} textarea`)?.focus();
			};
			(0, react.useEffect)(() => {
				const onKeyDown = (event) => {
					if (event.key !== "Tab") return;
					if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
					const target = event.target;
					if (!(target instanceof HTMLElement)) return;
					if (lockedRef.current || planRef.current === void 0) return;
					if (target.closest(COMPOSER_CARD) !== null) {
						event.preventDefault();
						event.stopPropagation();
						toggle();
						return;
					}
					if (target.closest(TAKEOVER_OR_DIALOG) !== null) return;
					if (target.closest(TEXT_EDITABLE) !== null) return;
					event.preventDefault();
					event.stopPropagation();
					toggle();
				};
				window.addEventListener("keydown", onKeyDown, true);
				return () => {
					window.removeEventListener("keydown", onKeyDown, true);
				};
			}, []);
			(0, react.useEffect)(() => {
				const onContextMenu = (event) => {
					const target = event.target;
					if (!(target instanceof HTMLElement)) return;
					if (target.closest(COMPOSER_CARD) === null) return;
					if (target.closest("textarea") === null && target.closest("[data-input-backdrop]") === null) return;
					event.preventDefault();
					event.stopPropagation();
					(typeof navigator.clipboard?.readText === "function" ? navigator.clipboard.readText().catch(() => "") : Promise.resolve("")).then((text) => {
						if (!aliveRef.current) return;
						if (text !== "") {
							const draft = inputRef.current.draft;
							const ta = document.querySelector(`${COMPOSER_CARD} textarea`);
							const start = ta !== null && typeof ta.selectionStart === "number" ? ta.selectionStart : draft.length;
							const end = ta !== null && typeof ta.selectionEnd === "number" ? ta.selectionEnd : start;
							inputActions.setDraft(draft.slice(0, start) + text + draft.slice(end));
							return;
						}
						const ta = document.querySelector(`${COMPOSER_CARD} textarea`);
						if (ta !== null) {
							ta.focus();
							try {
								document.execCommand("paste");
							} catch {}
						}
					});
				};
				window.addEventListener("contextmenu", onContextMenu, true);
				return () => {
					window.removeEventListener("contextmenu", onContextMenu, true);
				};
			}, []);
			if (plan === void 0) return null;
			const target = plan.pending ? !plan.active : plan.active;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
				type: "button",
				style: {
					display: "inline-flex",
					alignItems: "center",
					gap: 4,
					height: 24,
					padding: "0 10px",
					borderRadius: 6,
					border: "1px solid",
					borderColor: target ? "rgba(217, 180, 91, 0.55)" : "rgba(91, 157, 240, 0.55)",
					background: target ? "rgba(217, 180, 91, 0.12)" : "rgba(91, 157, 240, 0.10)",
					color: target ? PLAN_COLOR : BUILD_COLOR,
					fontSize: 12,
					lineHeight: 1,
					cursor: "pointer",
					fontFamily: "inherit",
					whiteSpace: "nowrap"
				},
				disabled: locked || busy,
				"aria-label": t("chip.aria"),
				title: t(target ? "chip.plan.title" : "chip.build.title"),
				onClick: toggle,
				children: [t(target ? "chip.plan.label" : "chip.build.label"), error !== null && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					style: {
						color: "#e06c75",
						fontWeight: 600
					},
					title: error,
					"aria-hidden": true,
					children: "!"
				})]
			});
		}
		//#endregion
		exports.ModeSwitcher = ModeSwitcher;
		exports.apply = apply;
		exports.en = en;
		exports.inject = inject;
		exports.zh = zh;
		return module.exports;
	}
});

//# sourceMappingURL=client.js.map