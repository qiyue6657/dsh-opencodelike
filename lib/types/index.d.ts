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
import { Context } from 'cordis';
import z from 'schemastery';
export declare const name = "dsh-opencodelike";
export declare const inject: readonly string[];
export interface Config {
    /**
     * 是否把「始终允许」按「会话 × 工具类别」记忆（持久化到 grants 文件，
     * 跨重载/重启保留）。关闭后选项收敛为「允许一次 / 拒绝」。
     */
    remember: boolean;
    /**
     * 是否按工具类别归类授权（edit 族 edit/write/str_replace_editor 共享
     * 「edit」授权键，bash 族 bash/pwsh 共享「bash」授权键；其余按工具名）。
     * 关闭后严格按工具名授权。
     */
    toolCategories: boolean;
    /**
     * 是否把 plan/build 模式语义写入 system prompt（随模式状态切换的条件
     * section）。关闭后本插件不注入任何模式引导文本。
     */
    modeRules: boolean;
}
export declare const Config: z<Schemastery.ObjectS<{
    remember: z<boolean, boolean>;
    toolCategories: z<boolean, boolean>;
    modeRules: z<boolean, boolean>;
}>, Schemastery.ObjectT<{
    remember: z<boolean, boolean>;
    toolCategories: z<boolean, boolean>;
    modeRules: z<boolean, boolean>;
}>>;
/**
 * Plan-mode guidance: hard no-mutation constraint (borrowed from OpenCode's
 * plan-mode reminder) plus the phased exploration/design/review/output
 * workflow. The tool catalog stays unchanged — the constraint is prompt-level
 * only, enforced by the model.
 */
export declare const PLAN_MODE_RULES: string;
/** Build-mode guidance: the user approved the plan; execute it. */
export declare const BUILD_MODE_RULES: string;
export declare function apply(ctx: Context, config: Config): void;
