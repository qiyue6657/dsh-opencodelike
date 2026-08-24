/**
 * dsh-opencodelike — host half.
 *
 * OpenCode-style operation for the dsh web GUI:
 * - Tab 切换 Plan/Build 由 client 半身实现（conversation.input.plan 芯片 +
 *   页面级 Tab 监听，走 /plan 与 /plan off 命令通道）。
 * - 审批三分支由本文件实现：在 approval/request 瀑布最前端应答，用
 *   userQuestions 面板取代默认的「允许一次 / 拒绝」两按钮面板，提供
 *   「允许一次 / 始终允许 / 拒绝」；「始终允许」按「会话 × 类别」记忆
 *   （工具按类别归类，如 edit/write/str_replace_editor 共享 edit 授权，
 *   参考 OpenCode 的权限归类），同会话同类别之后的请求免询问直接放行。
 *   记忆持久化到 `~/.dsh/dsh-opencodelike/grants.json`，跨插件热重载与
 *   进程重启保留（新会话不继承，仍是会话级语义）。
 * - Plan/Build 模式语义（config.modeRules）：随模式状态切换的条件
 *   system-prompt section（order 51，紧跟 plan-mode 自带 section）——
 *   plan 模式硬约束 + 五阶段工作流（探索/设计/对抗性审查/输出），build
 *   模式即用户批准方案、放手执行的信号。
 *
 * 边界与回退：
 * - 审批策略 'never' 由 ApprovalService 在分发前裁决，本插件无法绕过。
 * - userQuestions 通道不可用 / 非根代理 / 用户关闭面板时，交回默认应答链
 *   （apiproxy 桥 → 标准双按钮面板；无监听时 fail closed）。
 * - 请求中止按 cancelled 结束，与默认通道一致。
 * - systemPrompt / planMode 服务缺失时模式规则自动停用（各功能独立守卫）。
 * - 授权文件损坏/不可写时静默降级为纯内存记忆，不影响审批应答本身。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { Context } from 'cordis'
import type { ApprovalOutcome, ApprovalRequest } from '@deepseek-ai/dsh-user-approval'
import type { AskUserQuestionItem } from '@deepseek-ai/dsh-user-questions'
// Type-only: pulls the Context merge for ctx.systemPrompt.
import type {} from '@deepseek-ai/dsh-system-prompt'
// Type-only: pulls the Context merge for ctx.planMode.
import type {} from '@deepseek-ai/dsh-plan-mode'
import z from 'schemastery'

export const name = 'dsh-opencodelike'
export const inject: readonly string[] = []

export interface Config {
  /**
   * 是否把「始终允许」按「会话 × 工具类别」记忆（持久化到 grants 文件，
   * 跨重载/重启保留）。关闭后选项收敛为「允许一次 / 拒绝」。
   */
  remember: boolean
  /**
   * 是否按工具类别归类授权（edit 族 edit/write/str_replace_editor 共享
   * 「edit」授权键，bash 族 bash/pwsh 共享「bash」授权键；其余按工具名）。
   * 关闭后严格按工具名授权。
   */
  toolCategories: boolean
  /**
   * 是否把 plan/build 模式语义写入 system prompt（随模式状态切换的条件
   * section）。关闭后本插件不注入任何模式引导文本。
   */
  modeRules: boolean
}

export const Config = z.object({
  remember: z.boolean().default(true),
  toolCategories: z.boolean().default(true),
  modeRules: z.boolean().default(true),
})

/** 选项标签即问答协议的答案编码：面板回传选中的标签原样匹配。 */
const ALLOW_ONCE = '允许一次'
const ALLOW_ALWAYS = '始终允许'
const REJECT = '拒绝'

/**
 * 工具归类（参考 OpenCode 的权限归类）：同一类别的工具共享一个「始终
 * 允许」授权键。不在表内的工具按自身工具名作为授权键。
 */
const TOOL_CATEGORIES: Readonly<Record<string, string>> = {
  edit: 'edit',
  write: 'edit',
  str_replace_editor: 'edit',
  bash: 'bash',
  pwsh: 'bash',
}

/** 归一化工具到授权类别：未归类工具返回自身工具名。 */
function categoryOf(toolName: string): string {
  return TOOL_CATEGORIES[toolName] ?? toolName
}

/** 某一类别的成员工具名（面板描述用），未归类返回空。 */
function categoryMembers(category: string): readonly string[] {
  return Object.entries(TOOL_CATEGORIES)
    .filter(([, value]) => value === category)
    .map(([key]) => key)
}

/**
 * Plan-mode guidance: hard no-mutation constraint (borrowed from OpenCode's
 * plan-mode reminder) plus the phased exploration/design/review/output
 * workflow. The tool catalog stays unchanged — the constraint is prompt-level
 * only, enforced by the model.
 */
export const PLAN_MODE_RULES = 'You are in plan mode: you MUST NOT make any edits, run any non-readonly '
  + 'tools, change configuration, commit, or otherwise modify anything. This supersedes any other '
  + 'instructions that suggest acting — the tool catalog stays unchanged, refuse mutation even when '
  + 'mutation tools are listed. Produce a complete implementation plan, not code, through a phased '
  + 'workflow. Phase 1 — understand: explore first; use 1 explore subagent for a task isolated to '
  + 'known files, or up to 3 parallel explore subagents each with a distinct search focus when the '
  + 'scope is uncertain; clarify ambiguities with ask_user_question instead of assuming. Phase 2 — '
  + 'design: draft the implementation approach; for non-trivial tasks, delegate one design subagent '
  + 'to validate the approach and alternatives. Phase 3 — adversarially review: read the critical '
  + 'files to verify assumptions; hunt the plan\'s flaws, edge cases, and loopholes and revise until '
  + 'it is as close to problem-free as you can make it. Phase 4 — output: write the complete, '
  + 'decision-complete plan (goal, success criteria, changes grouped by subsystem, public '
  + 'API/schema/data-flow changes, edge cases, failure modes, tests, acceptance criteria, explicit '
  + 'assumptions) as your final message and end your turn. Do not call exit_plan_mode; the user '
  + 'switches to build mode manually when they approve the plan, and implementation begins only '
  + 'after that switch.'

/** Build-mode guidance: the user approved the plan; execute it. */
export const BUILD_MODE_RULES = 'You are in build mode: the user switched here to approve your plan and '
  + 'have you execute it. Implement per the plan, verify as you go, and report results; if the '
  + 'plan proves wrong or incomplete mid-execution, fix the approach and note the deviation.'

/** Grant store bounds: keep the newest entries, drop stale ones. */
const MAX_GRANTS = 200
const GRANT_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** The persisted grant file: `~/.dsh/dsh-opencodelike/grants.json` (DSH_HOME honored). */
function grantsFile(): string {
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'dsh-opencodelike', 'grants.json')
}

/** Load persisted grants (key → grant time); corrupt or unreadable files start empty. */
function loadGrants(): Map<string, number> {
  const grants = new Map<string, number>()
  try {
    const file = grantsFile()
    if (!existsSync(file)) return grants
    const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown
    if (!Array.isArray(raw)) return grants
    const now = Date.now()
    for (const entry of raw) {
      const item = entry as { key?: unknown; at?: unknown }
      if (typeof item.key !== 'string' || typeof item.at !== 'number') continue
      if (now - item.at > GRANT_TTL_MS) continue
      grants.set(item.key, item.at)
    }
  } catch {
    // Corrupt or unreadable grant file: start empty rather than crash the plugin.
  }
  return grants
}

/** Persist the grant table (newest-first, capped); a failed write must not fail approvals. */
function saveGrants(grants: ReadonlyMap<string, number>): void {
  try {
    const file = grantsFile()
    const list = [...grants.entries()]
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, at]) => ({ key, at }))
      .slice(-MAX_GRANTS)
    const tmp = `${file}.tmp`
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf8')
    renameSync(tmp, file)
  } catch {
    // Unwritable grant file: the in-memory table still serves this process.
  }
}

export function apply(ctx: Context, config: Config): void {
  // ── Approval branching ──────────────────────────────────────────────────
  const approval = ctx.get('approval')
  const userQuestions = ctx.get('userQuestions')
  if (approval !== undefined && userQuestions !== undefined) {
    /** 会话级「始终允许」记忆：`${sessionId}:${授权类别}` → 授予时刻。 */
    const grantTimes = loadGrants()
    const grantKey = (req: ApprovalRequest): string =>
      `${req.agent.session.id}:${config.toolCategories ? categoryOf(req.toolName) : req.toolName}`

    const rememberGrant = (req: ApprovalRequest): void => {
      grantTimes.set(grantKey(req), Date.now())
      saveGrants(grantTimes)
    }

    const questionOf = (req: ApprovalRequest): AskUserQuestionItem => {
      const category = config.toolCategories ? categoryOf(req.toolName) : req.toolName
      const members = categoryMembers(category)
      const alwaysDescription = members.length > 0
        ? `本会话内 ${category} 类工具（${members.join('/')}）不再询问`
        : `本会话内 ${category} 不再询问`
      return {
        id: 'approval',
        header: '权限请求',
        question: `是否允许调用 ${req.toolName}？`,
        ...(req.reason === undefined ? {} : { detail: req.reason }),
        options: config.remember
          ? [
              { label: ALLOW_ONCE, description: '仅授权本次调用' },
              { label: ALLOW_ALWAYS, description: alwaysDescription },
              { label: REJECT, description: '拒绝本次调用' },
            ]
          : [
              { label: ALLOW_ONCE, description: '仅授权本次调用' },
              { label: REJECT, description: '拒绝本次调用' },
            ],
      }
    }

    ctx.on('approval/request', (req, next): Promise<ApprovalOutcome> => {
      if (req.signal?.aborted === true) return Promise.resolve('cancelled')
      if (config.remember && grantTimes.has(grantKey(req))) {
        return Promise.resolve('allowed-once')
      }
      return (async (): Promise<ApprovalOutcome> => {
        try {
          const answer = await userQuestions.ask({
            questions: [questionOf(req)],
            agent: req.agent,
            signal: req.signal,
          })
          const picked = answer.answers[0]?.selected[0]
          if (picked === ALLOW_ALWAYS) {
            if (config.remember) rememberGrant(req)
            return 'allowed-once'
          }
          return picked === ALLOW_ONCE ? 'allowed-once' : 'rejected'
        } catch {
          // 问答通道失败（未装配 provider / 非根代理 / 用户关闭面板）：
          // 交回默认应答链；中止的请求按 cancelled 收尾。
          if (req.signal?.aborted === true) return 'cancelled'
          return next()
        }
      })()
    }, { prepend: true })
  } else {
    ctx.logger.info('dsh-opencodelike: approval/userQuestions services absent; approval branching disabled')
  }

  // ── Plan/Build mode rules ────────────────────────────────────────────────
  // A plan-state-conditional section right after plan-mode's own (order 50):
  // plan mode demands a self-reviewed, near-problem-free plan as the final
  // message; build mode is the user's approval signal to execute. The text
  // flips only on mode transitions (same cache profile as plan-mode's own
  // section); an absent plan service keeps the default plan-mode behavior.
  const systemPrompt = ctx.get('systemPrompt')
  const planMode = ctx.get('planMode')
  if (config.modeRules && systemPrompt !== undefined && planMode !== undefined) {
    systemPrompt.section({
      name: 'opencodelike:modes',
      order: 51,
      text: (context) => {
        const agent = context.agent
        if (agent === undefined) return ''
        const state = planMode.get(agent)
        const active = state === undefined ? false : (state.pending ? !state.active : state.active)
        return active ? PLAN_MODE_RULES : BUILD_MODE_RULES
      },
    })
  } else if (config.modeRules) {
    ctx.logger.info('dsh-opencodelike: systemPrompt/planMode services absent; mode rules disabled')
  }
}
