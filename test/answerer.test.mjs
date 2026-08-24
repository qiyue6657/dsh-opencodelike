/**
 * Host-half answerer self-test: boots a real cordis context with the
 * approval + user-questions + agents services, mounts the built plugin, and
 * drives approval/request with a registered fake agent and a scripted
 * question provider. Asserts the three-option branch, session-scoped
 * "always allow" memory, delegation fallback, and policy enforcement.
 *
 * Run from the plugin dir: node test/answerer.test.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from 'cordis'
import ApprovalService, { setApprovalPolicy } from '@deepseek-ai/dsh-user-approval'
import UserQuestionService from '@deepseek-ai/dsh-user-questions'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import * as plugin from '../lib/index.js'

const ALLOW_ONCE = '允许一次'
const ALLOW_ALWAYS = '始终允许'
const REJECT = '拒绝'

// Isolate the persisted grant file from the real DSH home for the whole run.
const TEST_HOME = mkdtempSync(join(tmpdir(), 'oc-mode-test-'))
process.env.DSH_HOME = TEST_HOME

/** Let one microtask turn settle before asserting on provider traffic. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

/** Minimal Agent stand-in (repo test pattern): the services only reach session.events/.append/.id. */
function fakeAgent(sessionId) {
  const events = [{ type: 'turn/start' }, { type: 'user/message' }]
  const appended = []
  const agent = {
    id: sessionId,
    session: {
      id: sessionId,
      events,
      append: (type, data) => {
        const event = { type, data }
        events.push(event)
        appended.push(event)
        return event
      },
    },
  }
  return { agent, appended, events }
}

/** Scripted user-questions provider: records requests, answers on demand. */
function scriptedProvider() {
  const seen = []
  let settle = null
  return {
    ask(request) {
      seen.push(request)
      return new Promise((resolve, reject) => { settle = { resolve, reject } })
    },
    answer(selected) {
      assert.ok(settle !== null, 'no pending question to answer')
      const s = settle
      settle = null
      s.resolve({ answers: [{ id: 'approval', selected }] })
    },
    fail(error) {
      assert.ok(settle !== null, 'no pending question to fail')
      const s = settle
      settle = null
      s.reject(error)
    },
    seen,
  }
}

async function mounted(config = {}) {
  const ctx = new Context()
  await ctx.plugin(ApprovalService)
  await ctx.plugin(UserQuestionService)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(plugin, config)
  return ctx
}

/** Register a fake agent as a live runtime root so userQuestions accepts it. */
function registerAgent(ctx, sessionId) {
  const fake = fakeAgent(sessionId)
  ctx.agents.register(fake.agent)
  return fake
}

let pass = 0
function ok(name) {
  pass += 1
  console.log(`  ✓ ${name}`)
}

// 1. Three-option branch: allow-once answers allowed-once and does not remember.
{
  const ctx = await mounted()
  const provider = scriptedProvider()
  ctx.userQuestions.registerProvider(provider)
  const { agent } = registerAgent(ctx, 's-test')

  const pending = ctx.approval.request({ agent, toolName: 'bash', reason: 'needs escalation' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(provider.seen.length, 1)
  const question = provider.seen[0].questions[0]
  assert.equal(question.id, 'approval')
  assert.deepEqual(question.options.map(o => o.label), [ALLOW_ONCE, ALLOW_ALWAYS, REJECT])
  assert.equal(question.detail, 'needs escalation')
  provider.answer([ALLOW_ONCE])
  assert.equal(await pending, 'allowed-once')
  ok('三选项面板（允许一次/始终允许/拒绝），允许一次 → allowed-once')

  const pending2 = ctx.approval.request({ agent, toolName: 'bash' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(provider.seen.length, 2, 'no memory without always-allow')
  provider.answer([ALLOW_ONCE])
  assert.equal(await pending2, 'allowed-once')
  ok('允许一次不记忆：同工具再次请求仍询问')
}

// 2. Always allow remembers per session × tool; other tools/sessions still ask.
{
  const ctx = await mounted()
  const provider = scriptedProvider()
  ctx.userQuestions.registerProvider(provider)
  const { agent } = registerAgent(ctx, 's-always')

  const pending1 = ctx.approval.request({ agent, toolName: 'bash' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  provider.answer([ALLOW_ALWAYS])
  assert.equal(await pending1, 'allowed-once')
  ok('始终允许 → allowed-once 并记忆')

  const pending2 = ctx.approval.request({ agent, toolName: 'bash' })
  assert.equal(await pending2, 'allowed-once')
  assert.equal(provider.seen.length, 1, 'remembered grant answers without asking')
  ok('同会话同工具免询问直接放行')

  const pending3 = ctx.approval.request({ agent, toolName: 'edit' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(provider.seen.length, 2, 'other tool still asks')
  provider.answer([REJECT])
  assert.equal(await pending3, 'rejected')
  ok('不同工具仍询问')

  const other = registerAgent(ctx, 's-other')
  const pending4 = ctx.approval.request({ agent: other.agent, toolName: 'bash' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(provider.seen.length, 3, 'other session not covered by the grant')
  provider.answer([ALLOW_ONCE])
  assert.equal(await pending4, 'allowed-once')
  ok('记忆按会话隔离：其他会话仍询问')
}

// 3. Reject maps to rejected.
{
  const ctx = await mounted()
  const provider = scriptedProvider()
  ctx.userQuestions.registerProvider(provider)
  const { agent } = registerAgent(ctx, 's-reject')

  const pending = ctx.approval.request({ agent, toolName: 'bash' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  provider.answer([REJECT])
  assert.equal(await pending, 'rejected')
  ok('拒绝 → rejected')
}

// 4. remember: false shrinks the options to two and never stores grants.
{
  const ctx = await mounted({ remember: false })
  const provider = scriptedProvider()
  ctx.userQuestions.registerProvider(provider)
  const { agent } = registerAgent(ctx, 's-two-opt')

  const pending1 = ctx.approval.request({ agent, toolName: 'bash' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  const options = provider.seen[0].questions[0].options.map(o => o.label)
  assert.deepEqual(options, [ALLOW_ONCE, REJECT])
  provider.answer([ALLOW_ONCE])
  assert.equal(await pending1, 'allowed-once')

  const pending2 = ctx.approval.request({ agent, toolName: 'bash' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(provider.seen.length, 2, 'remember=false must not remember')
  provider.answer([ALLOW_ONCE])
  assert.equal(await pending2, 'allowed-once')
  ok('remember:false → 两选项且不记忆')
}

// 5. Question-channel failure delegates to the next listener (default chain).
{
  const ctx = await mounted()
  const provider = scriptedProvider()
  ctx.userQuestions.registerProvider(provider)
  let defaultChainReached = false
  ctx.on('approval/request', (_req, next) => {
    defaultChainReached = true
    return next()
  })
  const { agent } = registerAgent(ctx, 's-fallback')

  const pending = ctx.approval.request({ agent, toolName: 'bash' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  provider.fail(new Error('provider disposed'))
  const outcome = await pending
  assert.equal(outcome, 'unavailable', 'default chain falls through to fail-closed unavailable')
  assert.equal(defaultChainReached, true)
  ok('问答通道失败 → 交回默认应答链（fail closed）')
}

// 6. Aborted request settles cancelled without asking.
{
  const ctx = await mounted()
  const provider = scriptedProvider()
  ctx.userQuestions.registerProvider(provider)
  const { agent } = registerAgent(ctx, 's-abort')
  const controller = new AbortController()
  controller.abort()

  const outcome = await ctx.approval.request({ agent, toolName: 'bash', signal: controller.signal })
  assert.equal(outcome, 'cancelled')
  assert.equal(provider.seen.length, 0)
  ok('已中止请求 → cancelled，不询问')
}

// 7. The 'never' policy is enforced by the service before our answerer.
{
  const ctx = await mounted()
  const provider = scriptedProvider()
  ctx.userQuestions.registerProvider(provider)
  const { agent } = registerAgent(ctx, 's-never')
  setApprovalPolicy(agent.session, 'never')

  const outcome = await ctx.approval.request({ agent, toolName: 'bash' })
  assert.equal(outcome, 'rejected')
  assert.equal(provider.seen.length, 0, 'never policy must not reach the answerer')
  ok('never 策略由服务端裁决，answerer 无法绕过')
}

// 8. Grants persist across plugin reloads (the reported repeated-prompt bug):
//    grant once, dispose the plugin fiber (HMR simulation), remount — the
//    same session × tool auto-answers without asking; other tools still ask.
{
  const ctx = new Context()
  await ctx.plugin(ApprovalService)
  await ctx.plugin(UserQuestionService)
  await ctx.plugin(AgentRegistry)
  const provider = scriptedProvider()
  ctx.userQuestions.registerProvider(provider)
  const { agent } = registerAgent(ctx, 's-persist')

  let fiber = await ctx.plugin(plugin, { remember: true })
  const pending1 = ctx.approval.request({ agent, toolName: 'bash' })
  await tick()
  provider.answer([ALLOW_ALWAYS])
  assert.equal(await pending1, 'allowed-once')

  // HMR reload: dispose the plugin fiber, mount a fresh instance.
  await fiber.dispose()
  fiber = await ctx.plugin(plugin, { remember: true })

  const pending2 = ctx.approval.request({ agent, toolName: 'bash' })
  assert.equal(await pending2, 'allowed-once')
  assert.equal(provider.seen.length, 1, 'reloaded instance auto-answers from the persisted grant')

  const pending3 = ctx.approval.request({ agent, toolName: 'edit' })
  await tick()
  assert.equal(provider.seen.length, 2, 'other tool still asks after reload')
  provider.answer([ALLOW_ONCE])
  assert.equal(await pending3, 'allowed-once')
  ok('授权持久化：重载后同会话同工具免询问，异工具仍询问')
}

// 9. Mode rules text: the exported guidance carries the hard no-mutation
//    constraint and the phased workflow.
{
  assert.ok(plugin.PLAN_MODE_RULES.includes('MUST NOT make any edits'), 'hard no-mutation constraint')
  assert.ok(plugin.PLAN_MODE_RULES.includes('Phase 1'), 'phased workflow present')
  assert.ok(plugin.PLAN_MODE_RULES.includes('exit_plan_mode'), 'manual-switch exit instruction')
  assert.ok(plugin.BUILD_MODE_RULES.includes('build mode'), 'build guidance present')
  ok('模式规则文本：硬约束 + 五阶段工作流')
}

// 10. Tool-category grants: granting 'edit' always auto-answers 'write' and
//     'str_replace_editor' (same edit category); 'bash' still asks.
{
  const ctx = await mounted()
  const provider = scriptedProvider()
  ctx.userQuestions.registerProvider(provider)
  const { agent } = registerAgent(ctx, 's-cat')

  const pending1 = ctx.approval.request({ agent, toolName: 'edit' })
  await tick()
  provider.answer([ALLOW_ALWAYS])
  assert.equal(await pending1, 'allowed-once')

  const pending2 = ctx.approval.request({ agent, toolName: 'write' })
  assert.equal(await pending2, 'allowed-once')
  assert.equal(provider.seen.length, 1, 'same-category write auto-answers')

  const pending3 = ctx.approval.request({ agent, toolName: 'str_replace_editor' })
  assert.equal(await pending3, 'allowed-once')
  assert.equal(provider.seen.length, 1, 'same-category str_replace_editor auto-answers')

  const pending4 = ctx.approval.request({ agent, toolName: 'bash' })
  await tick()
  assert.equal(provider.seen.length, 2, 'other category still asks')
  provider.answer([ALLOW_ONCE])
  assert.equal(await pending4, 'allowed-once')
  ok('工具归类：edit 授权覆盖 write/str_replace_editor，异类别仍询问')
}

delete process.env.DSH_HOME
rmSync(TEST_HOME, { recursive: true, force: true })

console.log(`\nALL PASS (${pass} groups)`)
