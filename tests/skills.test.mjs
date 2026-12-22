// tests/skills.test.mjs — fake-ctx integration tests for skill listing,
// global override persistence, and (0.2.x) user/preset-scope toggling.
import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import * as plugin from '../lib/index.js'
import { call, freshHome, makeCtx } from './helpers.mjs'

const OVERRIDE = 'dsh-mcp-manager-override'

// Fake ctx.skills: a name→definition map plus a live provider whose candidates
// always win (models the real registry's rank-0 override behavior).
function makeSkills() {
  const skills = new Map()
  let provider = null
  return {
    seed(name, def) {
      skills.set(name, {
        description: '',
        source: 'plugin-x',
        provider: 'filesystem',
        invocation: { modelInvocable: true, userInvocable: true },
        ...def,
        name,
      })
    },
    async snapshot() {
      const merged = new Map(skills)
      if (provider) {
        const output = await provider.list({})
        const candidates = Array.isArray(output) ? output : output.candidates
        for (const candidate of candidates) merged.set(candidate.name, (await provider.get(candidate, {})) || candidate)
      }
      return {
        skills: [...merged.values()]
          .map((skill) => ({
            name: skill.name,
            description: skill.description,
            whenToUse: skill.whenToUse,
            invocation: skill.invocation,
            source: skill.source,
            provider: skill.provider,
            path: skill.path,
          }))
          .sort((a, b) => (a.name < b.name ? -1 : 1)),
        complete: true,
      }
    },
    async get(name) {
      const overridden = provider ? await provider.get({ name }, {}) : undefined
      return overridden || skills.get(name)
    },
    registerProvider(create) {
      provider = create({ signal: { aborted: false, addEventListener() {} }, invalidate() {} })
    },
  }
}

function apply(home, skills, files) {
  const ctx = makeCtx(home, files, { skills })
  plugin.apply(ctx)
  return ctx
}

test('skill-list returns seeded skills sorted with invocation/source', async () => {
  const home = freshHome('dsh-skm-')
  const skills = makeSkills()
  skills.seed('writing-plans', { description: 'Plan docs', source: 'superpowers', provider: 'superpowers' })
  skills.seed('brainstorming', { description: 'Idea design', source: 'superpowers', provider: 'superpowers' })
  const ctx = apply(home, skills)
  const result = await call(ctx._route(), { op: 'skill-list', args: {} })
  assert.equal(result.json.ok, true)
  assert.deepEqual(result.json.skills.map((entry) => entry.name), ['brainstorming', 'writing-plans'])
  assert.equal(result.json.skills[0].invocation.modelInvocable, true)
  assert.equal(result.json.skills[0].source, 'superpowers')
  assert.equal(result.json.skills[0].disabled, false)
})

test('skill-toggle disables through the override provider, re-enables, persists, restores after restart', async () => {
  const home = freshHome('dsh-skm-')
  const skills = makeSkills()
  skills.seed('writing-plans', { description: 'Plan docs', source: 'superpowers', provider: 'superpowers' })
  let ctx = apply(home, skills)
  let result = await call(ctx._route(), { op: 'skill-toggle', args: { name: 'writing-plans', enabled: false } })
  assert.equal(result.json.ok, true)
  result = await call(ctx._route(), { op: 'skill-list', args: {} })
  const disabled = result.json.skills.find((entry) => entry.name === 'writing-plans')
  assert.equal(disabled.provider, OVERRIDE)
  assert.equal(disabled.disabled, true)
  assert.equal(disabled.invocation.modelInvocable, false)
  const stateFile = join(home, 'profiles', 'web', 'dsh-skill-manager.json')
  assert.ok(ctx._files.get(stateFile).includes('writing-plans'))

  result = await call(ctx._route(), { op: 'skill-toggle', args: { name: 'writing-plans', enabled: true } })
  assert.equal(result.json.ok, true)
  result = await call(ctx._route(), { op: 'skill-list', args: {} })
  const enabled = result.json.skills.find((entry) => entry.name === 'writing-plans')
  assert.equal(enabled.provider, 'superpowers')
  assert.equal(enabled.disabled, false)

  await call(ctx._route(), { op: 'skill-toggle', args: { name: 'writing-plans', enabled: false } })
  const files = ctx._files
  ctx = apply(home, skills, files)
  result = await call(ctx._route(), { op: 'skill-list', args: {} })
  const restored = result.json.skills.find((entry) => entry.name === 'writing-plans')
  assert.equal(restored.provider, OVERRIDE)
  assert.equal(restored.disabled, true)
})

test('skill-toggle requires an explicit boolean enabled', async () => {
  const home = freshHome('dsh-skm-')
  const ctx = apply(home, makeSkills())
  const result = await call(ctx._route(), { op: 'skill-toggle', args: { name: 'writing-plans' } })
  assert.equal(result.json.ok, false)
  assert.match(result.json.error, /boolean/)
})

test('skill-toggle on a missing skill returns an error', async () => {
  const home = freshHome('dsh-skm-')
  const ctx = apply(home, makeSkills())
  const result = await call(ctx._route(), { op: 'skill-toggle', args: { name: 'no-such-skill', enabled: false } })
  assert.equal(result.json.ok, false)
  assert.match(result.json.error, /skill not found/)
})

test('api route still enforces the CSRF gate for skill ops', async () => {
  const home = freshHome('dsh-skm-')
  const ctx = apply(home, makeSkills())
  const result = await call(ctx._route(), { op: 'skill-list', args: {} }, { 'x-dsh-plugin': 'wrong' })
  assert.equal(result.status, 403)
})

// ---------- user-level filesystem skills (~/.dsh/skills) ----------

const USER_SKILL_MD = [
  '---',
  'name: checking-dsh-plugin-updates',
  'description: 检查 DSH 插件更新并列出可用升级',
  'whenToUse: Use when asked to check for DSH plugin updates',
  'user-invocable: true',
  '---',
  '',
  '# body',
].join('\n')

test('skill-list merges user-level filesystem skills with source user-dsh', async () => {
  const home = freshHome('dsh-skm-')
  const skillsDir = join(home, 'user-skills')
  const files = new Map()
  files.set(join(skillsDir, 'checking-dsh-plugin-updates', 'SKILL.md'), USER_SKILL_MD)
  const skills = makeSkills()
  skills.seed('brainstorming', { description: 'Idea design', source: 'superpowers', provider: 'superpowers' })
  const ctx = makeCtx(home, files, { skills })
  ctx.fs.listDir = async (path) => (path === skillsDir ? [{ name: 'checking-dsh-plugin-updates' }] : [])
  process.env.DSH_MCP_MANAGER_SKILLS_DIR = skillsDir
  try {
    plugin.apply(ctx)
    const result = await call(ctx._route(), { op: 'skill-list', args: {} })
    assert.equal(result.json.ok, true)
    const user = result.json.skills.find((entry) => entry.name === 'checking-dsh-plugin-updates')
    assert.ok(user, 'user skill listed')
    assert.equal(user.source, 'user-dsh')
    assert.equal(user.userLevel, true)
    assert.equal(user.disabled, false)
    assert.match(user.description, /插件更新/)
    assert.equal(user.whenToUse, 'Use when asked to check for DSH plugin updates')
    assert.equal(user.invocation.modelInvocable, true)
    assert.equal(result.json.skills.length, 2)
  } finally {
    delete process.env.DSH_MCP_MANAGER_SKILLS_DIR
  }
})

test('skill-toggle can disable and re-enable a user-level filesystem skill', async () => {
  const home = freshHome('dsh-skm-')
  const skillsDir = join(home, 'user-skills')
  const skillMdPath = join(skillsDir, 'my-user-skill', 'SKILL.md')
  const files = new Map([[skillMdPath, '---\nname: my-user-skill\ndescription: A user skill\n---\nbody']])
  const ctx = makeCtx(home, files, { skills: makeSkills() })
  ctx.fs.listDir = async (path) => (path === skillsDir ? [{ name: 'my-user-skill' }] : [])
  process.env.DSH_MCP_MANAGER_SKILLS_DIR = skillsDir
  try {
    plugin.apply(ctx)
    let result = await call(ctx._route(), { op: 'skill-toggle', args: { name: 'my-user-skill', enabled: false } })
    assert.equal(result.json.ok, true)
    result = await call(ctx._route(), { op: 'skill-list', args: {} })
    let user = result.json.skills.find((entry) => entry.name === 'my-user-skill')
    assert.equal(user.disabled, true)
    assert.equal(user.provider, OVERRIDE)
    // The SKILL.md is never rewritten: the state file owns the change.
    assert.equal(ctx._files.get(skillMdPath), '---\nname: my-user-skill\ndescription: A user skill\n---\nbody')

    result = await call(ctx._route(), { op: 'skill-toggle', args: { name: 'my-user-skill', enabled: true } })
    assert.equal(result.json.ok, true)
    result = await call(ctx._route(), { op: 'skill-list', args: {} })
    user = result.json.skills.find((entry) => entry.name === 'my-user-skill')
    assert.equal(user.disabled, false)
  } finally {
    delete process.env.DSH_MCP_MANAGER_SKILLS_DIR
  }
})

// ---------------------------------------------------------------------------
// Audit fixes (batch 1 + 2): corrupt state file must never be treated as empty
// or overwritten, and skill-list must report partial/errored snapshots.
// ---------------------------------------------------------------------------

const STATE_FILE = (home) => join(home, 'profiles', 'web', 'dsh-skill-manager.json')

test('corrupt skill state file: list reports an error instead of claiming everything is enabled', async () => {
  for (const broken of ['{broken', 'null', '[]', '{"disabledSkills":"writing-plans"}', '{"version":1}', '']) {
    const home = freshHome('dsh-skm-')
    const skills = makeSkills()
    skills.seed('writing-plans', { description: 'Plan docs', source: 'superpowers', provider: 'superpowers' })
    const files = new Map([[STATE_FILE(home), broken]])
    const ctx = apply(home, skills, files)
    const result = await call(ctx._route(), { op: 'skill-list', args: {} })
    assert.equal(result.json.ok, false, `corrupt state (${JSON.stringify(broken)}) must not look like a clean list`)
    assert.equal(result.json.complete, false)
    assert.match(result.json.error, /skill state file/)
    assert.equal(result.json.warning, result.json.error, 'warning is available for UIs that render ok:true style notices')
    assert.equal(result.json.stateError, result.json.error)
    assert.ok(result.json.errors.some((e) => /skill state file/.test(e)))
    assert.ok(Array.isArray(result.json.skills), 'available skills are still returned')
    const row = result.json.skills.find((entry) => entry.name === 'writing-plans')
    assert.ok(row)
    assert.equal(row.disabled, false, 'unknown state is reported, not guessed')
    assert.equal(ctx._files.get(STATE_FILE(home)), broken, 'the original bytes are preserved verbatim')
  }
})

test('skill-toggle refuses to write while the state file is unreadable (either direction)', async () => {
  for (const enabled of [false, true]) {
    const home = freshHome('dsh-skm-')
    const skills = makeSkills()
    skills.seed('writing-plans', { description: 'Plan docs', source: 'superpowers', provider: 'superpowers' })
    // Both a truncated file and syntactically valid JSON of the wrong shape
    // block both toggle directions.
    const seed = enabled ? '{"version":1,"disabledSkills":' : '{broken'
    const files = new Map([[STATE_FILE(home), seed]])
    const ctx = apply(home, skills, files)
    const result = await call(ctx._route(), { op: 'skill-toggle', args: { name: 'writing-plans', enabled } })
    assert.equal(result.json.ok, false, `toggle enabled=${enabled}`)
    assert.match(result.json.error, /cannot update disabled skills: skill state file/)
    assert.match(result.json.error, /not valid JSON/)
    assert.equal(ctx._files.get(STATE_FILE(home)), seed, 'state file is byte-for-byte untouched')
    const listed = await call(ctx._route(), { op: 'skill-list', args: {} })
    const row = listed.json.skills.find((entry) => entry.name === 'writing-plans')
    assert.equal(row.provider, 'superpowers')
    assert.equal(row.disabled, false, 'no in-memory override was installed')
  }
})

test('skill state: a missing file is still an empty list, and read errors other than not-found are surfaced', async () => {
  const home = freshHome('dsh-skm-')
  const skills = makeSkills()
  skills.seed('writing-plans', { description: 'Plan docs', source: 'superpowers', provider: 'superpowers' })
  let ctx = apply(home, skills)
  let result = await call(ctx._route(), { op: 'skill-list', args: {} })
  assert.equal(result.json.ok, true)
  assert.equal(result.json.complete, true)
  assert.equal(result.json.error, undefined)
  assert.equal(result.json.warning, undefined)
  assert.equal(ctx._files.has(STATE_FILE(home)), false, 'listing does not create a state file')
  result = await call(ctx._route(), { op: 'skill-toggle', args: { name: 'writing-plans', enabled: false } })
  assert.equal(result.json.ok, true)
  assert.match(ctx._files.get(STATE_FILE(home)), /writing-plans/)

  // EACCES-style failures must not be mistaken for "no disabled skills".
  const home2 = freshHome('dsh-skm-')
  const files = new Map([[STATE_FILE(home2), '{"version":1,"disabledSkills":[]}']])
  const ctx2 = makeCtx(home2, files, { skills: makeSkills() })
  const originalRead = ctx2.fs.readText
  ctx2.fs.readText = async (path, ...rest) => {
    if (String(path) === STATE_FILE(home2)) {
      const error = new Error('permission denied')
      error.code = 'EACCES'
      throw error
    }
    return originalRead(path, ...rest)
  }
  plugin.apply(ctx2)
  result = await call(ctx2._route(), { op: 'skill-list', args: {} })
  assert.equal(result.json.ok, false)
  assert.equal(result.json.complete, false)
  assert.match(result.json.error, /skill state file could not be read: permission denied/)
  assert.equal(files.get(STATE_FILE(home2)), '{"version":1,"disabledSkills":[]}', 'unreadable file is not overwritten')
  result = await call(ctx2._route(), { op: 'skill-toggle', args: { name: 'anything', enabled: false } })
  assert.equal(result.json.ok, false)
  assert.match(result.json.error, /cannot update disabled skills: skill state file could not be read: permission denied/)
})

test('skill state: a well-formed state with disabled skills still restores overrides and completes', async () => {
  const home = freshHome('dsh-skm-')
  const skills = makeSkills()
  skills.seed('writing-plans', { description: 'Plan docs', source: 'superpowers', provider: 'superpowers' })
  const files = new Map([[STATE_FILE(home), JSON.stringify({ version: 1, disabledSkills: ['writing-plans'] })]])
  const ctx = apply(home, skills, files)
  const result = await call(ctx._route(), { op: 'skill-list', args: {} })
  assert.equal(result.json.ok, true)
  assert.equal(result.json.complete, true)
  const row = result.json.skills.find((entry) => entry.name === 'writing-plans')
  assert.equal(row.disabled, true)
  assert.equal(row.provider, OVERRIDE)
  assert.equal(result.json.warning, undefined)
})

test('skill-list reports an incomplete global snapshot as incomplete with rows preserved', async () => {
  const home = freshHome('dsh-skm-')
  const skills = makeSkills()
  skills.seed('brainstorming', { description: 'Idea design', source: 'superpowers', provider: 'superpowers' })
  const snapshot = skills.snapshot
  skills.snapshot = async (options) => {
    const snap = await snapshot(options)
    return { ...snap, complete: false, errors: ['provider scanner timed out'] }
  }
  const ctx = apply(home, skills)
  const result = await call(ctx._route(), { op: 'skill-list', args: {} })
  assert.equal(result.json.ok, true, 'the partial listing is still usable')
  assert.equal(result.json.complete, false)
  assert.match(result.json.warning, /global skill snapshot is incomplete: provider scanner timed out/)
  assert.ok(result.json.errors.some((e) => /provider scanner timed out/.test(e)))
  assert.deepEqual(result.json.skills.map((entry) => entry.name), ['brainstorming'])
})

test('skill-list reports a failed global snapshot and still returns what the other sources offer', async () => {
  const home = freshHome('dsh-skm-')
  const skills = makeSkills()
  skills.seed('brainstorming', { description: 'Idea design', source: 'superpowers', provider: 'superpowers' })
  skills.snapshot = async () => { throw new Error('registry unavailable') }
  const ctx = apply(home, skills)
  const result = await call(ctx._route(), { op: 'skill-list', args: {} })
  assert.equal(result.json.ok, true)
  assert.equal(result.json.complete, false)
  assert.match(result.json.warning, /global skill snapshot failed: registry unavailable/)
})

// Fake agent whose scoped skills view is driven by its own service.
function makeAgentsService(agents) {
  return { list: () => agents }
}
function makeAgent(id, service) {
  return {
    id,
    ctx: {
      get(name) { return name === 'skills' ? service : undefined },
      inject(deps, callback) {
        const child = {
          get(name) { return name === 'skills' ? service : undefined },
          get skills() { return service },
          effect(fn) { return fn() },
          on() {},
        }
        callback(child)
        return { dispose() {} }
      },
      effect(fn) { return fn() },
      on() {},
    },
  }
}

test('skill-list aggregates agent snapshots: one incomplete or failing agent makes complete false', async () => {
  const home = freshHome('dsh-skm-')
  const globalSkills = makeSkills()
  globalSkills.seed('global-skill', { description: 'Global', source: 'superpowers', provider: 'superpowers' })
  const readScoped = (definition) => ({
    registerProvider() {},
    async snapshot(options) {
      if (definition.throw) throw new Error(definition.throw)
      return { skills: definition.skills, complete: definition.complete, ...(definition.errors ? { errors: definition.errors } : {}) }
    },
    async get() { return undefined },
  })
  const okAgent = makeAgent('agent-ok', readScoped({
    complete: true,
    skills: [{ name: 'agent-ok-skill', description: 'OK', invocation: { modelInvocable: true, userInvocable: true }, source: 'user-dsh', provider: 'filesystem' }],
  }))
  const partialAgent = makeAgent('agent-partial', readScoped({
    complete: false,
    errors: ['one provider failed'],
    skills: [{ name: 'agent-partial-skill', description: 'Partial', invocation: { modelInvocable: true, userInvocable: true }, source: 'user-dsh', provider: 'filesystem' }],
  }))
  let ctx = makeCtx(home, new Map(), { skills: globalSkills, services: { agents: makeAgentsService([okAgent]) } })
  plugin.apply(ctx)
  let result = await call(ctx._route(), { op: 'skill-list', args: {} })
  assert.equal(result.json.ok, true)
  assert.equal(result.json.complete, true, 'all reachable snapshots complete')
  assert.equal(result.json.agents, 1)
  assert.deepEqual(result.json.skills.map((s) => s.name).sort(), ['agent-ok-skill', 'global-skill'])
  assert.equal(result.json.warning, undefined)

  ctx = makeCtx(home, new Map(), { skills: globalSkills, services: { agents: makeAgentsService([okAgent, partialAgent]) } })
  plugin.apply(ctx)
  result = await call(ctx._route(), { op: 'skill-list', args: {} })
  assert.equal(result.json.ok, true)
  assert.equal(result.json.complete, false, 'a reachable incomplete agent snapshot is surfaced')
  assert.equal(result.json.agents, 2)
  assert.match(result.json.warning, /agent skill snapshot is incomplete: one provider failed/)
  assert.deepEqual(result.json.skills.map((s) => s.name).sort(), ['agent-ok-skill', 'agent-partial-skill', 'global-skill'])

  const failingAgent = makeAgent('agent-fail', readScoped({ throw: 'scope disposed' }))
  ctx = makeCtx(home, new Map(), { skills: globalSkills, services: { agents: makeAgentsService([failingAgent]) } })
  plugin.apply(ctx)
  result = await call(ctx._route(), { op: 'skill-list', args: {} })
  assert.equal(result.json.ok, true)
  assert.equal(result.json.complete, false)
  assert.equal(result.json.agents, 1)
  assert.match(result.json.warning, /agent skill snapshot failed: scope disposed/)
  assert.deepEqual(result.json.skills.map((s) => s.name), ['global-skill'], 'global rows survive an agent failure')
})
