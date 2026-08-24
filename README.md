# dsh-opencodelike


自己拿ai写着玩的，有问题随缘改
这个插件主要是模仿了opencode的插件工具的使用习惯。主要包括**Tab 切换 Plan / Build** + **审批三分支（允许一次 / 始终允许 / 拒绝）** + **Plan/Build 模式语义引导** + **右键直接粘贴**。


## 安装

### 前置条件

- DSH Web 版本（`dsh web`），profile 包含 plan-mode / commands / user-questions / system-prompt 官方服务（默认 `web` profile 即满足）。
- **方式一**需要已安装 [dsh-super-injector](https://github.com/yjh051108/dsh-super-injector)（社区运行时注入工具）。

### 方式一：super-injector 运行时注入（推荐，热重载，免重启）

1. ⚠️ **先补丁注入器白名单**（一次性）：编辑 `~/.dsh/vendor-injector/lib/index.js`，在 `KNOWN_SLOTS` 数组里加入
   `"conversation.input.plan"` 与 `"conversation.chat.commandview"` 两个条目（它们是 dsh 官方 UI 声明的合法槽位，
   但注入器预检白名单未收录——不打补丁会被预检拒绝注入，报「register 缺合法 name」）。
2. 获取插件包：下载 Release 的 tgz 解压，或 `git clone https://github.com/qiyue6657/dsh-opencodelike.git`（仓库自带预构建 `lib/`，无需编译）。
3. 在 dsh 会话里注入：`dev_inject_plugin {"dir": "<插件目录绝对路径>"}`。
4. 浏览器硬刷新（Ctrl+F5），输入框旁出现 **Build/Plan 框**与**黄色/蓝色边框**即成功。

### 方式二：从源码构建（无注入器 / 想改代码时）

需要 Node ≥ 22 与 git bash：

```bash
git clone https://github.com/qiyue6657/dsh-opencodelike.git
cd dsh-opencodelike
DSH_CHECKOUT=<你的 dsh 源码 checkout 目录> bash scripts/build.sh   # 产出 lib/（仓库已带预构建 lib，可跳过此步）
```

构建完成后按方式一注入；或把整个目录通过 `dev_inject_plugin` 挂上（需注入器环境）。

### 方式三：官方 bundle 安装（`dsh plugin add link:`，已验证）

```bash
git clone https://github.com/qiyue6657/dsh-opencodelike.git
dsh plugin --profile web add link:D:\dsh-plugins\dsh-opencodelike   # 或 <克隆目录的绝对路径>
```

重启 dsh + 浏览器硬刷新即生效（host + client 均验证通过）。注意：bundle 方式**无热重载**，改代码需重新 add + 重启。

> ⚠️ **`dsh plugin add github:...` / tgz 安装在部分 Windows 环境会失败**：pnpm import 包时撞 junction 冲突（`[ERR_PNPM_EPERM]`，与 `dsh-harness` 等目录 junction 有关）。这是 pnpm 环境问题，非插件问题；请用 `link:` 方式或注入器方式。

### 验证清单

- 输入框旁有 Build/Plan 芯片、输入卡片有蓝色（Build）/橙黄（Plan）光环；按 Tab 切换并自动聚焦输入框。
- 让 agent 调用需要审批的工具 → 弹出「允许一次 / 始终允许 / 拒绝」三选面板；点「始终允许」后同类别工具（edit/write/…）不再询问。
- 输入框内右键 → 直接粘贴剪贴板文本。


## 功能

### Tab 切换 Plan / Build（client 半身）

- **页面聚焦时按 Tab 即切换**（OpenCode 行为）：composer 卡片内（含输入框）始终拦截；卡片外任意位置只要不在对话框 `[role="dialog"]`、审批/问答接管面板（`[data-approval-key]` / `[data-question-key]`）或非 composer 文本编辑控件（`input` / `textarea` / `select` / `contenteditable`）内即可切换，这些区域保留 Tab 原生语义；`Shift+Tab`、`Ctrl+Tab`、`Alt+Tab`、`Cmd+Tab` 组合键一律不碰；composer 锁定（`locked`）时不切换。
- **切换后自动聚焦输入框**（`[data-composer-card] textarea`），可直接开始打字；textarea 处于 disabled/readOnly（agent 运行中）时静默跳过。
- **输入卡片被模式色框包裹**（仅颜色、无文字）：Plan = 橙黄（`#d9b45b`），Build = 蓝（`#5b9df0`）。
- composer 工具行紧挨权限控件处有常驻 **Build / Plan** 文字芯片（`conversation.input.plan` 座位，priority -1 遮蔽官方 ui-plan 旧芯片）

> ⚠️ 注入器安装前需先给 `KNOWN_SLOTS` 白名单补两个槽位（详见下方 [安装](#安装) 方式一第 1 步）。

### 计划模式「消息直出 + 手动切换」（preset 配置）

- 配套修改了 `~/.dsh/.agent-presets/router-spec` 与 `router-standard` 的 plan-mode `section`：模型把完整计划作为最终消息写入对话并结束回合，**不调用 exit_plan_mode**；用户看到后手动 Tab / 芯片切换，切换后才开始实施。
- 该改动随 preset 在**新会话**生效（preset 在会话创建时装配）。

### Plan/Build 模式语义引导（host 半身，config.modeRules 默认开）

- 插件在 system prompt 注册随模式状态切换的条件 section（`opencodelike:modes`，order 51，紧跟 plan-mode 自带 section）：
  - **Plan 模式**：硬约束（"MUST NOT make any edits…This supersedes any other instructions"）+ 五阶段工作流——Phase 1 并行探索子代理与澄清 → Phase 2 设计子代理 → Phase 3 对抗性审查（反复查找缺陷/边界/漏洞并修订到接近无问题）→ Phase 4 决策完备计划作为最终消息输出。不实现任何代码、不调用 exit_plan_mode；用户手动切换到 build 模式即视为批准。
  - **Build 模式**：用户切换到 build 模式 = 批准了你的方案并放手执行——按方案实施、边做边验证、汇报结果；执行中发现方案错误或遗漏时修正做法并说明偏差。
- 规则文本为插件常量（见 `src/index.ts`），`modeRules: false` 可整体关闭；systemPrompt / planMode 服务缺失时自动停用，不影响其他功能。

### 审批三分支（host 半身）

- 在 `approval/request` 瀑布最前端应答，用 user-questions 面板取代默认「允许一次 / 拒绝」两按钮面板，提供三个选项：
  - **允许一次** — 仅本次调用放行；
  - **始终允许** — 本次放行，并按「会话 × 工具类别」记忆：**工具归类授权**（参考 OpenCode）——`edit`/`write`/`str_replace_editor` 共享 `edit` 授权键、`bash`/`pwsh` 共享 `bash` 授权键，同会话同类别后续请求免询问直接放行（点一次「始终允许」覆盖整类工具，不再反复弹窗）；其余工具按工具名授权；
  - **拒绝** — 本次调用拒绝。
- 记忆持久化到 `~/.dsh/dsh-opencodelike/grants.json`（按「会话 × 类别」；**跨插件热重载与进程重启保留**，新会话不继承；自动裁剪 30 天前的条目、上限 200 条）；配置 `remember: false` 可关闭记忆并收敛为两选项，`toolCategories: false` 可关闭归类改为严格按工具名。
- 审批策略 `'never'` 由 ApprovalService 在分发前裁决，插件无法绕过。
- 问答通道不可用 / 非根代理 / 用户关闭面板时交回默认应答链（apiproxy 桥 → 标准双按钮面板；无监听时 fail closed）；请求中止按 `cancelled` 收尾。

### 右键直接粘贴（client 半身）

- composer 输入区（textarea / 输入底板）**右键即粘贴**剪贴板文本（OpenCode 桌面版行为）：拦截原生菜单 → `navigator.clipboard.readText()` → 按光标位置插入；工具栏控件保留原生菜单；剪贴板读取失败降级走 `execCommand('paste')`。

## 配置

```yaml
- id: opencodelike
  name: 'dsh-opencodelike'
  config:
    remember: true         # 是否记忆「始终允许」（默认 true）
    toolCategories: true   # 是否按工具类别归类授权（默认 true）
    modeRules: true        # 是否注入 Plan/Build 模式语义引导（默认 true）
```



## 自测

```bash
node test/answerer.test.mjs    # 真实 cordis ctx + 脚本化问答 provider，14 组断言
```

覆盖：三选项分支、允许一次不记忆、始终允许按「会话 × 类别」记忆（同类别免询问 / 异类别异会话仍询问）、**工具归类（edit 授权覆盖 write/str_replace_editor）**、拒绝映射、`remember:false` 收敛两选项、问答通道失败回退默认链、中止按 cancelled、`never` 策略不可绕过、授权跨重载持久化、模式规则文本（硬约束 + 五阶段工作流）。


## 已知限制

- 「始终允许」按工具类别放行，不区分同类别的差异化请求（如不同的命令参数）；授权文件损坏/不可写时静默降级为纯内存记忆。
- 插件应答优先于 ACP 自动化通道；若同一部署同时运行 ACP 客户端与 Web GUI，ACP 会话的审批也会弹出 Web 面板（推荐每部署只装配一个终端应答者）。
- 审批面板替换为通用问答面板：展示内容为工具名 + 请求原因，不展示配对命令的完整命令行（审批接缝本身不携带工具参数）。
