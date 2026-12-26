// tests/mcpm.test.mjs — fake-ctx integration tests for MCP CRUD, YAML editing,
// the 0.2.x config fields, pluginManager/configEditor integration, and the
// optional token gate.
import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import * as plugin from '../lib/index.js'
import { call, freshHome, makeCtx } from './helpers.mjs'

const MCP = '@deepseek-ai/dsh-mcp-client'
const PROFILE_PATCH = (home) => join(home, 'profiles', 'web', 'cordis.patch.yml')
const HOME_PATCH = (home) => join(home, 'cordis.patch.yml')

function apply(home, extra) {
  const ctx = makeCtx(home, null, extra)
  plugin.apply(ctx)
  return ctx
}

test('mcpm-add (stdio) writes a 0.2.x insert block; mcpm-list reads it back', async () => {
  const home = freshHome('dsh-mcp-')
  const ctx = apply(home)
  let result = await call(ctx._route(), {
    op: 'mcpm-add',
    args: {
      serverName: 'github',
      transport: 'stdio',
      command: 'npx -y @modelcontextprotocol/server-github',
      args: '--foo\nbar',
      env: 'TOKEN=abc',
      cwd: 'F:\\work',
      toolCallTimeoutMs: 12000,
      failOnStartupError: true,
      maxInstructionBytes: 4096,
      reconnect: { enabled: false, initialDelayMs: 1000, maxDelayMs: 20000, maxAttempts: 3 },
      level: 'project',
    },
  })
  assert.equal(result.json.ok, true)
  const patch = ctx._files.get(PROFILE_PATCH(home))
  assert.match(patch, /- insert:/)
  assert.match(patch, /name: "@deepseek-ai\/dsh-mcp-client"/)
  assert.match(patch, /serverName: github/)
  assert.match(patch, /cwd: F:\\work/)
  assert.match(patch, /toolCallTimeoutMs: 12000/)
  assert.match(patch, /failOnStartupError: true/)
  assert.match(patch, /maxInstructionBytes: 4096/)
  assert.match(patch, /reconnect:/)
  assert.match(patch, /maxAttempts: 3/)

  result = await call(ctx._route(), { op: 'mcpm-list', args: {} })
  assert.equal(result.json.ok, true)
  const row = result.json.rows.find((entry) => entry.id === 'mcp-github')
  assert.equal(row.serverName, 'github')
  assert.equal(row.transport, 'stdio')
  assert.deepEqual(row.args, ['--foo', 'bar'])
  assert.deepEqual(row.env, { TOKEN: 'abc' })
  assert.equal(row.cwd, 'F:\\work')
  assert.equal(row.toolCallTimeoutMs, 12000)
  assert.equal(row.failOnStartupError, true)
  assert.equal(row.maxInstructionBytes, 4096)
  assert.deepEqual(row.reconnect, { enabled: false, initialDelayMs: 1000, maxDelayMs: 20000, maxAttempts: 3 })
})

test('args round-trip: quoted values containing ":" survive list/edit reparse', async () => {
  const home = freshHome('dsh-mcp-')
  const ctx = apply(home)
  const argsText = 'F:/AI/proj/tools/apktool/server.py,\n--workspace,\nF:/AI/proj/tools/workspace/apktool'
  const expected = ['F:/AI/proj/tools/apktool/server.py', '--workspace', 'F:/AI/proj/tools/workspace/apktool']
  let result = await call(ctx._route(), {
    op: 'mcpm-add',
    args: { serverName: 'apktool', transport: 'stdio', command: 'F:/AI/proj/.venv/Scripts/python.exe', args: argsText },
  })
  assert.equal(result.json.ok, true)
  result = await call(ctx._route(), { op: 'mcpm-list', args: {} })
  const row = result.json.rows.find((entry) => entry.id === 'mcp-apktool')
  assert.deepEqual(row.args, expected)

  result = await call(ctx._route(), {
    op: 'mcpm-edit',
    args: { id: 'mcp-apktool', level: 'project', serverName: 'apktool', transport: 'stdio', command: 'F:/AI/proj/.venv/Scripts/python.exe', args: row.args.join('\n'), env: '' },
  })
  assert.equal(result.json.ok, true)
  result = await call(ctx._route(), { op: 'mcpm-list', args: {} })
  assert.deepEqual(result.json.rows.find((entry) => entry.id === 'mcp-apktool').args, expected)
})

test('mcpm-add (streamable-http) with headers; values stay YAML-safe', async () => {
  const home = freshHome('dsh-mcp-')
  const ctx = apply(home)
  let result = await call(ctx._route(), {
    op: 'mcpm-add',
    args: { serverName: 'http1', transport: 'streamable-http', url: 'https://host/mcp', headers: 'Authorization=Bearer x: y\nX-Foo=*bar' },
  })
  assert.equal(result.json.ok, true)
  const patch = ctx._files.get(PROFILE_PATCH(home))
  assert.match(patch, /url: https:\/\/host\/mcp/)
  assert.match(patch, /Authorization: ["']Bearer x: y["']/)
  assert.match(patch, /X-Foo: ["']\*bar["']/)
  result = await call(ctx._route(), { op: 'mcpm-list', args: {} })
  const row = result.json.rows.find((entry) => entry.id === 'mcp-http1')
  assert.equal(row.transport, 'streamable-http')
  assert.deepEqual(row.headers, { Authorization: 'Bearer x: y', 'X-Foo': '*bar' })
})

test('mcpm-set-enabled disables then re-enables through the patch layer', async () => {
  const home = freshHome('dsh-mcp-')
  const ctx = apply(home)
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'svc1', transport: 'stdio', command: 'echo hi' } })
  let result = await call(ctx._route(), { op: 'mcpm-set-enabled', args: { id: 'mcp-svc1', level: 'project', enabled: false } })
  assert.equal(result.json.ok, true)
  let patch = ctx._files.get(PROFILE_PATCH(home))
  assert.match(patch, /- id: mcp-svc1/)
  assert.match(patch, /disabled: true/)
  result = await call(ctx._route(), { op: 'mcpm-list', args: {} })
  assert.equal(result.json.rows.find((entry) => entry.id === 'mcp-svc1').disabled, true)

  result = await call(ctx._route(), { op: 'mcpm-set-enabled', args: { id: 'mcp-svc1', level: 'project', enabled: true } })
  assert.equal(result.json.ok, true)
  patch = ctx._files.get(PROFILE_PATCH(home))
  assert.ok(!/disabled: true/.test(patch), 'disable override removed')
  result = await call(ctx._route(), { op: 'mcpm-list', args: {} })
  assert.equal(result.json.rows.find((entry) => entry.id === 'mcp-svc1').disabled, false)
})

test('mcpm-set-enabled prefers pluginManager for a live profile row', async () => {
  const home = freshHome('dsh-mcp-')
  const calls = []
  const pluginManager = {
    async listPlugins() {
      return [{ entryId: 'include:mcp-svc2', patchId: 'mcp-svc2', moduleName: MCP, enabled: true, fiberPhase: 'active' }]
    },
    async setPluginEnabled(id, enabled) {
      calls.push([id, enabled])
      return { changed: true, application: 'applied' }
    },
  }
  const ctx = apply(home, { services: { pluginManager } })
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'svc2', transport: 'stdio', command: 'echo hi' } })
  const before = ctx._files.get(PROFILE_PATCH(home))
  const result = await call(ctx._route(), { op: 'mcpm-set-enabled', args: { id: 'mcp-svc2', level: 'project', enabled: false } })
  assert.equal(result.json.ok, true)
  assert.deepEqual(calls, [['include:mcp-svc2', false]])
  assert.equal(ctx._files.get(PROFILE_PATCH(home)), before, 'pluginManager path does not rewrite the patch')
})

test('mcpm-edit uses configEditor for a live profile row', async () => {
  const home = freshHome('dsh-mcp-')
  const edited = []
  const entry = { options: { id: 'mcp-cfg', name: MCP, config: { serverName: 'cfg', transport: 'stdio', command: 'old' } }, fiber: { state: 2 } }
  const configEditor = {
    entries() { return [entry] },
    configuration() { return [{ entry, inherited: {}, override: {} }] },
    async edit(target, change) {
      edited.push(change(target.options.config, {}))
    },
  }
  const ctx = apply(home, { services: { configEditor } })
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'cfg', transport: 'stdio', command: 'old' } })
  const before = ctx._files.get(PROFILE_PATCH(home))
  const result = await call(ctx._route(), {
    op: 'mcpm-edit',
    args: { id: 'mcp-cfg', level: 'project', serverName: 'cfg', transport: 'stdio', command: 'new' },
  })
  assert.equal(result.json.ok, true)
  assert.equal(edited.length, 1)
  assert.equal(edited[0].command, 'new')
  assert.equal(ctx._files.get(PROFILE_PATCH(home)), before, 'configEditor path does not rewrite the insert block')
})

test('mcpm-restart returns ok without a live inventory', async () => {
  const home = freshHome('dsh-mcp-')
  const ctx = apply(home)
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'svc3', transport: 'stdio', command: 'echo hi' } })
  const result = await call(ctx._route(), { op: 'mcpm-restart', args: { id: 'mcp-svc3', level: 'project' } })
  assert.equal(result.json.ok, true)
})

test('mcpm-remove deletes the insert and every override for the id', async () => {
  const home = freshHome('dsh-mcp-')
  const ctx = apply(home)
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'gone', transport: 'stdio', command: 'echo hi' } })
  await call(ctx._route(), { op: 'mcpm-set-enabled', args: { id: 'mcp-gone', level: 'project', enabled: false } })
  const result = await call(ctx._route(), { op: 'mcpm-remove', args: { id: 'mcp-gone', level: 'project' } })
  assert.equal(result.json.ok, true)
  const patch = ctx._files.get(PROFILE_PATCH(home))
  assert.ok(!patch.includes('mcp-gone'), 'all traces removed')
  const after = await call(ctx._route(), { op: 'mcpm-list', args: {} })
  assert.equal(after.json.rows.some((entry) => entry.id === 'mcp-gone'), false)
})

test('mcpm-edit rewrites the profile row; a legacy global level is rejected', async () => {
  const home = freshHome('dsh-mcp-')
  const ctx = apply(home)
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'ed1', transport: 'stdio', command: 'old cmd' } })
  let result = await call(ctx._route(), { op: 'mcpm-edit', args: { id: 'mcp-ed1', serverName: 'ed1', transport: 'stdio', command: 'new cmd' } })
  assert.equal(result.json.ok, true)
  result = await call(ctx._route(), { op: 'mcpm-list', args: {} })
  assert.equal(result.json.rows.find((entry) => entry.id === 'mcp-ed1').command, 'new cmd')

  result = await call(ctx._route(), { op: 'mcpm-edit', args: { id: 'mcp-ed1', level: 'global', serverName: 'ed1', transport: 'stdio', command: 'again' } })
  assert.equal(result.json.ok, false)
  assert.match(result.json.error, /read-only/)
  assert.ok(!ctx._files.get(HOME_PATCH(home)).includes('mcp-ed1'))
})

test('home rows are listed read-only and cannot be edited, toggled, or removed', async () => {
  const home = freshHome('dsh-mcp-')
  const ctx = apply(home)
  ctx._files.set(HOME_PATCH(home), [
    '- insert:',
    '    - id: mcp-home',
    '      name: "@deepseek-ai/dsh-mcp-client"',
    '      config:',
    '        serverName: home',
    '        transport: stdio',
    '        command: echo home',
    '',
  ].join('\n'))

  let result = await call(ctx._route(), { op: 'mcpm-list', args: {} })
  assert.equal(result.json.ok, true)
  const row = result.json.rows.find((entry) => entry.id === 'mcp-home')
  assert.equal(row.level, 'home')
  assert.equal(row.readOnly, true)
  assert.equal(row.readOnlyReason, 'home')
  assert.equal(result.json.paths.home, HOME_PATCH(home))

  for (const payload of [
    { op: 'mcpm-set-enabled', args: { id: 'mcp-home', enabled: false } },
    { op: 'mcpm-remove', args: { id: 'mcp-home' } },
    { op: 'mcpm-edit', args: { id: 'mcp-home', serverName: 'home', transport: 'stdio', command: 'changed' } },
  ]) {
    result = await call(ctx._route(), payload)
    assert.equal(result.json.ok, false, payload.op)
  }
  assert.ok(ctx._files.get(HOME_PATCH(home)).includes('mcp-home'), 'home row left untouched')

  result = await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'home2', transport: 'stdio', command: 'echo', level: 'global' } })
  assert.equal(result.json.ok, false)
  assert.match(result.json.error, /read-only/)
})

test('a home override makes the matching profile row read-only', async () => {
  const home = freshHome('dsh-mcp-')
  const ctx = apply(home)
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'ovr', transport: 'stdio', command: 'echo' } })
  ctx._files.set(HOME_PATCH(home), [
    '- id: mcp-ovr',
    '  name: "@deepseek-ai/dsh-mcp-client"',
    '  disabled: true',
    '',
  ].join('\n'))

  const result = await call(ctx._route(), { op: 'mcpm-list', args: {} })
  const row = result.json.rows.find((entry) => entry.id === 'mcp-ovr')
  assert.equal(row.level, 'profile')
  assert.equal(row.readOnly, true)
  assert.equal(row.readOnlyReason, 'overridden-by-home')
  assert.equal(row.disabled, true)
  const edit = await call(ctx._route(), { op: 'mcpm-edit', args: { id: 'mcp-ovr', serverName: 'ovr', transport: 'stdio', command: 'changed' } })
  assert.equal(edit.json.ok, false)
  assert.match(edit.json.error, /home patch/)
})

test('mcpm-import adds new rows and skips existing ids/names', async () => {
  const home = freshHome('dsh-mcp-')
  const ctx = apply(home)
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'exist', transport: 'stdio', command: 'echo' } })
  const json = JSON.stringify([
    { serverName: 'new1', transport: 'stdio', command: 'echo a', level: 'project' },
    { serverName: 'exist', transport: 'stdio', command: 'echo b' },
    { serverName: 'bad url', transport: 'streamable-http', url: 'not-a-url' },
  ])
  const result = await call(ctx._route(), { op: 'mcpm-import', args: { json } })
  assert.equal(result.json.ok, true)
  assert.deepEqual(result.json.added, ['mcp-new1'])
  assert.equal(result.json.skipped.length, 2)
})

test('mcpm-export returns JSON without loader-only rows', async () => {
  const home = freshHome('dsh-mcp-')
  const ctx = apply(home)
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'exp1', transport: 'stdio', command: 'echo' } })
  const result = await call(ctx._route(), { op: 'mcpm-export', args: {} })
  assert.equal(result.json.ok, true)
  const parsed = JSON.parse(result.json.json)
  assert.ok(Array.isArray(parsed.rows))
  assert.equal(parsed.rows.length, 1)
  assert.equal(parsed.rows[0].serverName, 'exp1')
})

test('mcpm-set-enabled requires an explicit boolean enabled', async () => {
  const home = freshHome('dsh-mcp-')
  const ctx = apply(home)
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'bool1', transport: 'stdio', command: 'echo' } })
  const result = await call(ctx._route(), { op: 'mcpm-set-enabled', args: { id: 'mcp-bool1' } })
  assert.equal(result.json.ok, false)
  assert.match(result.json.error, /boolean/)
})

test('origin gate accepts loopback aliases and rejects another port', async () => {
  const home = freshHome('dsh-mcp-')
  const ctx = apply(home)
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'origin1', transport: 'stdio', command: 'echo' } })
  let result = await call(ctx._route(), { op: 'mcpm-list', args: {} }, { origin: 'http://localhost:1618' })
  assert.equal(result.status, 200)
  assert.equal(result.json.ok, true)
  result = await call(ctx._route(), { op: 'mcpm-list', args: {} }, { origin: 'http://localhost:9999' })
  assert.equal(result.status, 403)
})

test('origin gate accepts matching Host and X-Forwarded-Host for public/proxied access', async () => {
  const home = freshHome('dsh-mcp-')
  const ctx = apply(home)
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'origin2', transport: 'stdio', command: 'echo' } })

  // Exact server.getOrigin() still allowed.
  let result = await call(ctx._route(), { op: 'mcpm-list', args: {} }, { origin: 'http://127.0.0.1:1618' })
  assert.equal(result.status, 200)
  assert.equal(result.json.ok, true)

  // Public --trusted-host / --public-url where server.getOrigin() points to the bind address.
  result = await call(ctx._route(), { op: 'mcpm-list', args: {} }, {
    origin: 'http://203.0.113.10:3301',
    host: '203.0.113.10:3301',
  })
  assert.equal(result.status, 200)
  assert.equal(result.json.ok, true)

  // Reverse proxy via X-Forwarded-Host (with and without default TLS port).
  result = await call(ctx._route(), { op: 'mcpm-list', args: {} }, {
    origin: 'https://dsh.example.com',
    'x-forwarded-host': 'dsh.example.com, internal.proxy',
  })
  assert.equal(result.status, 200)
  assert.equal(result.json.ok, true)

  result = await call(ctx._route(), { op: 'mcpm-list', args: {} }, {
    origin: 'https://dsh.example.com',
    'x-forwarded-host': 'dsh.example.com:443',
  })
  assert.equal(result.status, 200)
  assert.equal(result.json.ok, true)

  // Real cross-origin request remains rejected.
  result = await call(ctx._route(), { op: 'mcpm-list', args: {} }, {
    origin: 'https://evil.example',
    host: '203.0.113.10:3301',
    'x-forwarded-host': 'dsh.example.com',
  })
  assert.equal(result.status, 403)
  assert.equal(result.json.error, 'cross-origin request rejected')
})

test('token gate: write ops rejected without x-dsh-token, read ops stay open', async () => {
  const home = freshHome('dsh-mcp-')
  const ctx = makeCtx(home)
  plugin.apply(ctx, { token: 'sekrit' })
  let result = await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'tok1', transport: 'stdio', command: 'echo' } })
  assert.equal(result.json.ok, false)
  assert.match(result.json.error, /token/)
  result = await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'tok1', transport: 'stdio', command: 'echo' } }, { 'x-dsh-token': 'sekrit' })
  assert.equal(result.json.ok, true)
  result = await call(ctx._route(), { op: 'mcpm-remove', args: { id: 'mcp-tok1', level: 'project' } }, { 'x-dsh-token': 'nope' })
  assert.equal(result.json.ok, false)
  result = await call(ctx._route(), { op: 'mcpm-list', args: {} })
  assert.equal(result.json.ok, true)
  result = await call(ctx._route(), { op: 'plugin-version', args: {} })
  assert.equal(result.json.ok, true)
})

test('request body cap rejects oversized payloads', async () => {
  const home = freshHome('dsh-mcp-')
  const ctx = apply(home)
  const big = 'x'.repeat(2 * 1024 * 1024)
  const result = await call(ctx._route(), { op: 'mcpm-import', args: { json: big } }, {}, JSON.stringify({ op: 'mcpm-import', args: { json: big } }))
  assert.equal(result.json.ok, false)
  assert.match(result.json.error, /请求体过大/)
})

// --- mcpm-tools: MCP service tool preview ---
function toolsCtx(home, schemas) {
  return makeCtx(home, null, { tools: { register() {}, schemas: () => schemas } })
}

test('mcpm-tools lists tools for a server with name/description/parameter summary', async () => {
  const home = freshHome('dsh-mcp-')
  const schemas = [
    { name: 'mcp__github__get_repo', description: 'Fetch a repository by name.', parameters: { type: 'object', properties: { repo: { type: 'string', description: 'owner/name' }, limit: { type: 'integer', description: 'max results' } }, required: ['repo'] } },
    { name: 'mcp__github__list_issues', description: 'List issues for a repo.', parameters: { type: 'object', properties: { repo: { type: 'string', description: 'owner/name' } }, required: ['repo'] } },
    { name: 'mcp__tavily__search', description: 'Web search.', parameters: { type: 'object', properties: { query: { type: 'string', description: 'the query' } }, required: ['query'] } },
    { name: 'some_other_tool', description: 'Not MCP-prefixed, ignored.' },
  ]
  const ctx = toolsCtx(home, schemas)
  plugin.apply(ctx)
  const result = await call(ctx._route(), { op: 'mcpm-tools', args: { serverName: 'github' } })
  assert.equal(result.json.ok, true)
  assert.equal(result.json.tools.length, 2)
  const getRepo = result.json.tools.find((tool) => tool.name === 'get_repo')
  assert.ok(getRepo)
  assert.equal(getRepo.description, 'Fetch a repository by name.')
  const repoParam = getRepo.parameters.find((param) => param.key === 'repo')
  assert.equal(repoParam.required, true)
  assert.equal(repoParam.type, 'string')
})

test('mcpm-tools returns empty for unknown server or no tools', async () => {
  const home = freshHome('dsh-mcp-')
  const ctx = toolsCtx(home, [{ name: 'mcp__tavily__search', description: 'x', parameters: { type: 'object', properties: {} } }])
  plugin.apply(ctx)
  const result = await call(ctx._route(), { op: 'mcpm-tools', args: { serverName: 'nope' } })
  assert.equal(result.json.ok, true)
  assert.deepEqual(result.json.tools, [])
})

test('mcpm-tools returns ok:false when schemas() throws', async () => {
  const home = freshHome('dsh-mcp-')
  const ctx = makeCtx(home, null, { tools: { register() {}, schemas: () => { throw new Error('registry exploded') } } })
  plugin.apply(ctx)
  const result = await call(ctx._route(), { op: 'mcpm-tools', args: { serverName: 'github' } })
  assert.equal(result.json.ok, false)
  assert.match(result.json.error, /registry exploded/)
})

test('0.3.x fields: startupTimeoutMs, closeTimeoutMs, toolLoading round-trip and validation', async () => {
  const home = freshHome('dsh-mcp-')
  const ctx = apply(home)
  let result = await call(ctx._route(), {
    op: 'mcpm-add',
    args: { serverName: 'slow', transport: 'stdio', command: 'echo hi', startupTimeoutMs: 30000, closeTimeoutMs: 8000, toolLoading: 'on-demand' },
  })
  assert.equal(result.json.ok, true)
  let patch = ctx._files.get(PROFILE_PATCH(home))
  assert.match(patch, /startupTimeoutMs: 30000/)
  assert.match(patch, /closeTimeoutMs: 8000/)
  assert.match(patch, /toolLoading: on-demand/)

  result = await call(ctx._route(), { op: 'mcpm-list', args: {} })
  let row = result.json.rows.find((entry) => entry.id === 'mcp-slow')
  assert.equal(row.startupTimeoutMs, 30000)
  assert.equal(row.closeTimeoutMs, 8000)
  assert.equal(row.toolLoading, 'on-demand')

  // editing back to defaults clears the overrides instead of keeping stale values
  result = await call(ctx._route(), { op: 'mcpm-edit', args: { id: 'mcp-slow', serverName: 'slow', transport: 'stdio', command: 'echo hi', startupTimeoutMs: 60000, closeTimeoutMs: 5000, toolLoading: 'eager' } })
  assert.equal(result.json.ok, true)
  patch = ctx._files.get(PROFILE_PATCH(home))
  assert.match(patch, /startupTimeoutMs: 60000/)
  assert.doesNotMatch(patch, /closeTimeoutMs/, '5000 is the mcp-client default and is omitted')
  assert.doesNotMatch(patch, /toolLoading/, 'eager is the mcp-client default and is omitted')
  result = await call(ctx._route(), { op: 'mcpm-list', args: {} })
  row = result.json.rows.find((entry) => entry.id === 'mcp-slow')
  assert.equal(row.startupTimeoutMs, 60000)
  assert.equal(row.closeTimeoutMs, null)
  assert.equal(row.toolLoading, 'eager')

  const bad = await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'bad', transport: 'stdio', command: 'echo', toolLoading: 'lazy' } })
  assert.equal(bad.json.ok, false)
  assert.match(bad.json.error, /toolLoading/)
})

test('0.3.x opaque fields (expandTemplates, oauth, credential templates) survive edits', async () => {
  const home = freshHome('dsh-mcp-')
  const files = new Map()
  plugin.apply(makeCtx(home, files))
  const patch = [
    '- insert:',
    '    - id: mcp-auth',
    '      name: "@deepseek-ai/dsh-mcp-client"',
    '      config:',
    '        serverName: auth',
    '        transport: streamable-http',
    '        url: https://mcp.example.com/mcp',
    '        headers:',
    '          Authorization: "Bearer ${credential:MCP_TOKEN}"',
    '        expandTemplates: true',
    '        oauth:',
    '          clientId: my-client',
    '',
  ].join('\n')
  files.set(PROFILE_PATCH(home), patch)
  const ctx = makeCtx(home, files)
  plugin.apply(ctx)
  const result = await call(ctx._route(), { op: 'mcpm-edit', args: { id: 'mcp-auth', serverName: 'auth', transport: 'streamable-http', url: 'https://mcp.example.com/mcp2', headers: 'Authorization=Bearer ${credential:MCP_TOKEN}' } })
  assert.equal(result.json.ok, true)
  const updated = ctx._files.get(PROFILE_PATCH(home))
  assert.match(updated, /expandTemplates: true/)
  assert.match(updated, /clientId: my-client/)
  assert.match(updated, /\$\{credential:MCP_TOKEN\}/)
  assert.match(updated, /mcp2/)
})

// --- DSH 0.3.0 compatibility ---

test('api route registers anonymous auth so 0.3.x admission does not 401', async () => {
  const home = freshHome('dsh-mcp-')
  const ctx = apply(home)
  const route = ctx._route()
  assert.ok(route, 'route registered')
  assert.equal(route.kind, 'exact')
  assert.equal(route.path, '/dsh-mcp-manager/api')
  assert.equal(route.auth, 'anonymous', 'explicit anonymous admission keeps the plugin alive on 0.3.x')
  const result = await call(route, { op: 'plugin-version', args: {} })
  assert.equal(result.status, 200)
  assert.equal(result.json.ok, true)
})

test('0.3.x tool listing: mcpm-list counts tools via tools.getAll()', async () => {
  const home = freshHome('dsh-mcp-')
  const list = [
    { name: 'mcp__tavily__search', description: 'web search', parameters: {} },
    { name: 'mcp__tavily__extract', description: 'extract', parameters: {} },
    { name: 'mcp__other__x', description: 'x', parameters: {} },
  ]
  const ctx = makeCtx(home, null, { tools: { register() {}, getAll: () => list } })
  plugin.apply(ctx)
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'tavily', transport: 'stdio', command: 'echo' } })
  const result = await call(ctx._route(), { op: 'mcpm-list', args: {} })
  assert.equal(result.json.ok, true)
  const row = result.json.rows.find((entry) => entry.id === 'mcp-tavily')
  assert.equal(row.toolCount, 2)
})

test('0.3.x tool preview: mcpm-tools reads tools.getAll() and reports its errors', async () => {
  const home = freshHome('dsh-mcp-')
  const ctx = makeCtx(home, null, {
    tools: { register() {}, getAll: () => [{ name: 'mcp__github__get_repo', description: 'Fetch a repository.', parameters: { type: 'object', properties: { repo: { type: 'string' } }, required: ['repo'] } }] },
  })
  plugin.apply(ctx)
  const result = await call(ctx._route(), { op: 'mcpm-tools', args: { serverName: 'github' } })
  assert.equal(result.json.ok, true)
  assert.equal(result.json.tools.length, 1)
  assert.equal(result.json.tools[0].name, 'get_repo')
  assert.equal(result.json.tools[0].parameters[0].key, 'repo')

  const broken = freshHome('dsh-mcp-')
  const ctx2 = makeCtx(broken, null, { tools: { register() {}, getAll: () => { throw new Error('getAll failed') } } })
  plugin.apply(ctx2)
  const error = await call(ctx2._route(), { op: 'mcpm-tools', args: { serverName: 'github' } })
  assert.equal(error.json.ok, false)
  assert.match(error.json.error, /getAll failed/)
})

test('mcpm-set-enabled treats pluginManager cancelled as an error', async () => {
  const home = freshHome('dsh-mcp-')
  const pluginManager = {
    async listPlugins() { return [{ entryId: 'include:mcp-svc9', patchId: 'mcp-svc9', moduleName: MCP, enabled: true, fiberPhase: 'active' }] },
    async setPluginEnabled() { return { changed: false, application: 'cancelled', error: { diagnostic: 'approval denied' } } },
  }
  const ctx = apply(home, { services: { pluginManager } })
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'svc9', transport: 'stdio', command: 'echo' } })
  const result = await call(ctx._route(), { op: 'mcpm-set-enabled', args: { id: 'mcp-svc9', enabled: false } })
  assert.equal(result.json.ok, false)
  assert.match(result.json.error, /approval denied/)
})

test('mcpm-set-enabled passes through restart-required as a warning', async () => {
  const home = freshHome('dsh-mcp-')
  const pluginManager = {
    async listPlugins() { return [{ entryId: 'include:mcp-svc10', patchId: 'mcp-svc10', moduleName: MCP, enabled: true, fiberPhase: 'active' }] },
    async setPluginEnabled() { return { changed: true, application: 'restart-required' } },
  }
  const ctx = apply(home, { services: { pluginManager } })
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'svc10', transport: 'stdio', command: 'echo' } })
  const result = await call(ctx._route(), { op: 'mcpm-set-enabled', args: { id: 'mcp-svc10', enabled: false } })
  assert.equal(result.json.ok, true)
  assert.match(result.json.warning, /restart/)
})

test('mcpm-edit prefers configEditor.editRow() on 0.3.x for disabled/failed rows without a fiber', async () => {
  const home = freshHome('dsh-mcp-')
  const calls = []
  // In 0.3.x a disabled or failed row is addressable but has no live fiber.
  const entry = { options: { id: 'mcp-cfg2', name: MCP, config: { serverName: 'cfg2', transport: 'stdio', command: 'old', disabled: true } } }
  const configEditor = {
    entries() { return [entry] },
    async edit() { calls.push('edit'); throw new Error('row is disabled') },
    async editRow(target, change) { calls.push('editRow'); calls.push(change(target.options.config, {})) },
  }
  const ctx = apply(home, { services: { configEditor } })
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'cfg2', transport: 'stdio', command: 'old' } })
  const before = ctx._files.get(PROFILE_PATCH(home))
  const result = await call(ctx._route(), { op: 'mcpm-edit', args: { id: 'mcp-cfg2', serverName: 'cfg2', transport: 'stdio', command: 'new' } })
  assert.equal(result.json.ok, true)
  assert.deepEqual(calls.map((c) => typeof c === 'string' ? c : c.command), ['editRow', 'new'])
  assert.equal(ctx._files.get(PROFILE_PATCH(home)), before, 'configEditor path does not rewrite the YAML directly')
})

test('mcpm-edit falls back to edit() when editRow() is absent (0.2.x)', async () => {
  const home = freshHome('dsh-mcp-')
  const calls = []
  const entry = { options: { id: 'mcp-cfg3', name: MCP, config: { serverName: 'cfg3', transport: 'stdio', command: 'old' } }, fiber: { state: 2 } }
  const configEditor = {
    entries() { return [entry] },
    async edit(target, change) { calls.push(change(target.options.config, {})) },
  }
  const ctx = apply(home, { services: { configEditor } })
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'cfg3', transport: 'stdio', command: 'old' } })
  const before = ctx._files.get(PROFILE_PATCH(home))
  const result = await call(ctx._route(), { op: 'mcpm-edit', args: { id: 'mcp-cfg3', serverName: 'cfg3', transport: 'stdio', command: 'new' } })
  assert.equal(result.json.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].command, 'new')
  assert.equal(ctx._files.get(PROFILE_PATCH(home)), before, 'configEditor path does not rewrite the YAML directly')
})

// ---------------------------------------------------------------------------
// Audit fixes (batch 1 + 2): configEditor routing, error reporting, write
// serialization, list completeness, tool parity, export, body decoding, args.
// ---------------------------------------------------------------------------

// Capture the model-facing tool definitions registered by apply().
function captureApply(home, { tools = {}, services } = {}) {
  const captured = new Map()
  const registry = {
    register(def) {
      captured.set(def.name, def)
      return () => {}
    },
    getAll: () => [],
    ...tools,
  }
  const ctx = apply(home, { tools: registry, ...(services ? { services } : {}) })
  return { ctx, captured }
}

test('mcpm-edit still prefers editRow() for an active row when both editor methods exist', async () => {
  const home = freshHome('dsh-mcp-')
  const calls = []
  const entry = { options: { id: 'mcp-active', name: MCP, config: { serverName: 'active', transport: 'stdio', command: 'old' } }, fiber: { state: 2 } }
  const configEditor = {
    entries() { return [entry] },
    async edit() { calls.push('edit'); throw new Error('edit() must not be used when editRow() exists') },
    async editRow(target, change) { calls.push('editRow'); calls.push(change(target.options.config, {})) },
  }
  const { ctx } = captureApply(home, { services: { configEditor } })
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'active', transport: 'stdio', command: 'old' } })
  const before = ctx._files.get(PROFILE_PATCH(home))
  const result = await call(ctx._route(), { op: 'mcpm-edit', args: { id: 'mcp-active', serverName: 'active', transport: 'stdio', command: 'new' } })
  assert.equal(result.json.ok, true)
  assert.deepEqual(calls.map((c) => (typeof c === 'string' ? c : c.command)), ['editRow', 'new'])
  assert.equal(ctx._files.get(PROFILE_PATCH(home)), before, 'YAML untouched when editRow() accepted the change')
})

test('mcpm-edit writes YAML when configEditor has no unique entry or no usable method for the row', async () => {
  const cases = [
    {
      label: 'no entry for the id',
      configEditor: { entries: () => [{ options: { id: 'mcp-other' }, fiber: { state: 2 } }], async editRow() { throw new Error('must not be called') }, async edit() { throw new Error('must not be called') } },
    },
    {
      label: 'duplicate entries for the id',
      configEditor: { entries: () => [
        { options: { id: 'mcp-cfg-yaml' }, fiber: { state: 2 } },
        { options: { id: 'mcp-cfg-yaml' }, fiber: { state: 2 } },
      ], async editRow() { throw new Error('must not be called') } },
    },
    {
      label: '0.2.x editor without editRow() and without a fiber',
      configEditor: { entries: () => [{ options: { id: 'mcp-cfg-yaml' } }], async edit() { throw new Error('must not be called') } },
    },
  ]
  for (const { label, configEditor } of cases) {
    const home = freshHome('dsh-mcp-')
    const { ctx } = captureApply(home, { services: { configEditor } })
    await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'cfg-yaml', transport: 'stdio', command: 'old' } })
    const result = await call(ctx._route(), { op: 'mcpm-edit', args: { id: 'mcp-cfg-yaml', serverName: 'cfg-yaml', transport: 'stdio', command: 'new' } })
    assert.equal(result.json.ok, true, label)
    assert.match(ctx._files.get(PROFILE_PATCH(home)), /command: new/, label)
  }
})

test('mcpm-edit reports a rejected editRow() as an error and never falls back to YAML', async () => {
  const home = freshHome('dsh-mcp-')
  const calls = []
  const entry = { options: { id: 'mcp-reject', name: MCP, config: { serverName: 'reject', transport: 'stdio', command: 'old' } } }
  const configEditor = {
    entries() { return [entry] },
    async edit() { calls.push('edit'); return undefined },
    async editRow() { calls.push('editRow'); throw new Error('schema rejected: unknown option') },
  }
  const { ctx } = captureApply(home, { services: { configEditor } })
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'reject', transport: 'stdio', command: 'old' } })
  const before = ctx._files.get(PROFILE_PATCH(home))
  const result = await call(ctx._route(), { op: 'mcpm-edit', args: { id: 'mcp-reject', serverName: 'reject', transport: 'stdio', command: 'new', unknownField: 'x' } })
  assert.equal(result.json.ok, false)
  assert.equal(result.json.error, 'schema rejected: unknown option')
  assert.equal(result.json.warning, undefined, 'no ok-with-warning fallback')
  assert.deepEqual(calls, ['editRow'], 'edit() and YAML are not tried after editRow() rejects')
  assert.equal(ctx._files.get(PROFILE_PATCH(home)), before, 'rejected edit leaves the YAML byte-for-byte untouched')
})

test('mcpm-edit reports a rejecting edit() on 0.2.x as an error without YAML fallback', async () => {
  const home = freshHome('dsh-mcp-')
  const calls = []
  const entry = { options: { id: 'mcp-reject2', name: MCP, config: { serverName: 'reject2', transport: 'stdio', command: 'old' } }, fiber: { state: 2 } }
  const configEditor = {
    entries() { return [entry] },
    async edit() { calls.push('edit'); throw new Error('invalid configuration') },
  }
  const { ctx } = captureApply(home, { services: { configEditor } })
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'reject2', transport: 'stdio', command: 'old' } })
  const before = ctx._files.get(PROFILE_PATCH(home))
  const result = await call(ctx._route(), { op: 'mcpm-edit', args: { id: 'mcp-reject2', serverName: 'reject2', transport: 'stdio', command: 'new' } })
  assert.equal(result.json.ok, false)
  assert.equal(result.json.error, 'invalid configuration')
  assert.deepEqual(calls, ['edit'])
  assert.equal(ctx._files.get(PROFILE_PATCH(home)), before)
})

test('mcpm-edit reports a synchronous throw from editRow() as an error', async () => {
  const home = freshHome('dsh-mcp-')
  const entry = { options: { id: 'mcp-sync', name: MCP, config: { serverName: 'sync', transport: 'stdio', command: 'old' } } }
  const configEditor = {
    entries() { return [entry] },
    editRow() { throw new Error('synchronous validation failure') },
  }
  const { ctx } = captureApply(home, { services: { configEditor } })
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'sync', transport: 'stdio', command: 'old' } })
  const before = ctx._files.get(PROFILE_PATCH(home))
  const result = await call(ctx._route(), { op: 'mcpm-edit', args: { id: 'mcp-sync', serverName: 'sync', transport: 'stdio', command: 'new' } })
  assert.equal(result.json.ok, false)
  assert.match(result.json.error, /synchronous validation failure/)
  assert.equal(ctx._files.get(PROFILE_PATCH(home)), before)
})

// Delay fs.writeText so concurrent requests would overlap their read-check-write
// windows unless the host serializes the whole operation.
function slowWrites(ctx, delayMs = 8) {
  const original = ctx.fs.writeText.bind(ctx.fs)
  ctx.fs.writeText = async (...args) => {
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    return original(...args)
  }
}

test('concurrent mcpm-add calls with the same serverName admit exactly one row', async () => {
  const home = freshHome('dsh-mcp-')
  const { ctx } = captureApply(home)
  slowWrites(ctx)
  const route = ctx._route()
  const payload = { op: 'mcpm-add', args: { serverName: 'dup', transport: 'stdio', command: 'echo one' } }
  const [a, b] = await Promise.all([call(route, payload), call(route, payload)])
  const oks = [a.json, b.json].filter((r) => r.ok === true)
  const failures = [a.json, b.json].filter((r) => r.ok === false)
  assert.equal(oks.length, 1, 'exactly one add wins')
  assert.equal(failures.length, 1)
  assert.match(failures[0].error, /serverName "dup" already exists/)
  const patch = ctx._files.get(PROFILE_PATCH(home))
  assert.equal((patch.match(/serverName: dup\b/g) || []).length, 1, 'only one row written')
  const listed = await call(route, { op: 'mcpm-list', args: {} })
  const rows = listed.json.rows.filter((r) => r.serverName === 'dup')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].id, 'mcp-dup')
})

test('concurrent mcpm-add calls with different names both land with distinct ids', async () => {
  const home = freshHome('dsh-mcp-')
  const { ctx } = captureApply(home)
  slowWrites(ctx)
  const route = ctx._route()
  const [a, b] = await Promise.all([
    call(route, { op: 'mcpm-add', args: { serverName: 'one', transport: 'stdio', command: 'echo one' } }),
    call(route, { op: 'mcpm-add', args: { serverName: 'two', transport: 'stdio', command: 'echo two' } }),
  ])
  assert.equal(a.json.ok, true)
  assert.equal(b.json.ok, true)
  const listed = await call(route, { op: 'mcpm-list', args: {} })
  assert.deepEqual(listed.json.rows.map((r) => [r.id, r.serverName]).sort(), [['mcp-one', 'one'], ['mcp-two', 'two']])
})

test('concurrent mcpm-edit calls racing for one serverName produce exactly one rename', async () => {
  const home = freshHome('dsh-mcp-')
  const { ctx } = captureApply(home)
  const route = ctx._route()
  await call(route, { op: 'mcpm-add', args: { serverName: 'alpha', transport: 'stdio', command: 'echo a' } })
  await call(route, { op: 'mcpm-add', args: { serverName: 'beta', transport: 'stdio', command: 'echo b' } })
  slowWrites(ctx)
  const [a, b] = await Promise.all([
    call(route, { op: 'mcpm-edit', args: { id: 'mcp-alpha', serverName: 'shared', transport: 'stdio', command: 'echo a' } }),
    call(route, { op: 'mcpm-edit', args: { id: 'mcp-beta', serverName: 'shared', transport: 'stdio', command: 'echo b' } }),
  ])
  const oks = [a.json, b.json].filter((r) => r.ok === true)
  const failures = [a.json, b.json].filter((r) => r.ok === false)
  assert.equal(oks.length, 1, 'exactly one rename wins')
  assert.equal(failures.length, 1)
  assert.match(failures[0].error, /already used by mcp-(alpha|beta)/)
  const listed = await call(route, { op: 'mcpm-list', args: {} })
  const rows = listed.json.rows
  assert.equal(rows.filter((r) => r.serverName === 'shared').length, 1)
  assert.deepEqual(rows.map((r) => r.id).sort(), ['mcp-alpha', 'mcp-beta'], 'both rows survive')
  const patch = ctx._files.get(PROFILE_PATCH(home))
  assert.equal((patch.match(/serverName: shared\b/g) || []).length, 1)
  assert.equal((patch.match(/command: echo a/g) || []).length, 1)
  assert.equal((patch.match(/command: echo b/g) || []).length, 1)
})

test('mcpm-list reports a corrupt profile patch as ok:false, keeps readable rows, and the list tool throws', async () => {
  const home = freshHome('dsh-mcp-')
  const { ctx, captured } = captureApply(home)
  ctx._files.set(HOME_PATCH(home), [
    '- insert:',
    '    - id: mcp-home',
    '      name: "@deepseek-ai/dsh-mcp-client"',
    '      config:',
    '        serverName: home',
    '        transport: stdio',
    '        command: echo home',
    '',
  ].join('\n'))
  const broken = 'not: [valid yaml\n'
  ctx._files.set(PROFILE_PATCH(home), broken)
  const result = await call(ctx._route(), { op: 'mcpm-list', args: {} })
  assert.equal(result.json.ok, false)
  assert.match(result.json.error, /^profile: /)
  assert.match(result.json.warning, /^profile: /)
  assert.equal(result.json.complete, false)
  assert.ok(result.json.errors.some((e) => e.startsWith('profile: ')))
  assert.ok(Array.isArray(result.json.rows))
  assert.ok(result.json.rows.some((r) => r.id === 'mcp-home' && r.level === 'home'), 'rows from the readable layer are kept')
  assert.equal(ctx._files.get(PROFILE_PATCH(home)), broken, 'corrupt file is never rewritten by a list')
  const listTool = captured.get('mcp_manager_list')
  assert.ok(listTool)
  await assert.rejects(() => listTool.execute({}, {}), /^Error: profile: /)
})

test('mcpm-list surfaces tool-listing failures as an advisory warning without losing rows', async () => {
  for (const registry of [
    { register() {}, getAll: () => { throw new Error('getAll exploded') } },
    { register() {}, schemas: () => { throw new Error('schemas exploded') } },
  ]) {
    const home = freshHome('dsh-mcp-')
    const ctx = makeCtx(home, null, { tools: registry })
    plugin.apply(ctx)
    await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'advisory', transport: 'stdio', command: 'echo' } })
    const result = await call(ctx._route(), { op: 'mcpm-list', args: {} })
    assert.equal(result.json.ok, true)
    assert.equal(result.json.complete, false, 'tool counts are unavailable, so the listing is not complete')
    assert.equal(result.json.error, undefined)
    assert.match(result.json.warning, /tool listing failed: (getAll|schemas) exploded/)
    assert.ok(result.json.errors.some((e) => /tool listing failed/.test(e)))
    const row = result.json.rows.find((r) => r.id === 'mcp-advisory')
    assert.ok(row, 'rows still listed')
    assert.equal(row.toolCount, 0)
  }
})

test('mcp_manager_list model tool reports advisory tool-listing failures as notes', async () => {
  const home = freshHome('dsh-mcp-')
  const { ctx, captured } = captureApply(home, { tools: { getAll: () => { throw new Error('registry unavailable') } } })
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'note1', transport: 'stdio', command: 'echo' } })
  const out = await captured.get('mcp_manager_list').execute({}, {})
  assert.match(out, /mcp-note1 \| note1 \|/)
  assert.match(out, /Notes:\ntool listing failed: registry unavailable/)
})

test('mcp_manager_add declares and forwards the full 0.3.x option set', async () => {
  const home = freshHome('dsh-mcp-')
  const { ctx, captured } = captureApply(home)
  const add = captured.get('mcp_manager_add')
  assert.ok(add)
  const expected = {
    serverName: 'string', transport: 'string', url: 'string', command: 'string', args: 'string', headers: 'string',
    env: 'string', cwd: 'string', toolCallTimeoutMs: 'number', startupTimeoutMs: 'number', closeTimeoutMs: 'number',
    toolLoading: 'string', failOnStartupError: 'boolean', maxInstructionBytes: 'number', catalogDescriptionMaxLength: 'number',
    reconnectEnabled: 'boolean', reconnectInitialDelayMs: 'number', reconnectMaxDelayMs: 'number', reconnectMaxAttempts: 'number',
    enabled: 'boolean',
  }
  for (const [key, type] of Object.entries(expected)) {
    assert.equal(add.parameters.properties[key]?.type, type, `parameter ${key}`)
  }
  assert.deepEqual(add.parameters.required.sort(), ['serverName', 'transport'])
  const out = await add.execute({
    serverName: 'full',
    transport: 'stdio',
    command: 'echo hi',
    args: '--cwd "F:/my dir" --flag',
    maxInstructionBytes: 4096,
    catalogDescriptionMaxLength: 300,
    reconnectEnabled: false,
    reconnectInitialDelayMs: 1000,
    reconnectMaxDelayMs: 20000,
    reconnectMaxAttempts: 3,
    enabled: false,
  }, {})
  assert.equal(out, 'OK: added mcp-full')
  const patch = ctx._files.get(PROFILE_PATCH(home))
  assert.match(patch, /maxInstructionBytes: 4096/)
  assert.match(patch, /catalogDescriptionMaxLength: 300/)
  assert.match(patch, /reconnect:/)
  assert.match(patch, /enabled: false/)
  assert.match(patch, /initialDelayMs: 1000/)
  assert.match(patch, /maxDelayMs: 20000/)
  assert.match(patch, /maxAttempts: 3/)
  assert.match(patch, /disabled: true/)
  const listed = await call(ctx._route(), { op: 'mcpm-list', args: {} })
  const row = listed.json.rows.find((r) => r.id === 'mcp-full')
  assert.equal(row.disabled, true)
  assert.equal(row.maxInstructionBytes, 4096)
  assert.equal(row.catalogDescriptionMaxLength, 300)
  assert.deepEqual(row.args, ['--cwd', 'F:/my dir', '--flag'])
  assert.deepEqual(row.reconnect, { enabled: false, initialDelayMs: 1000, maxDelayMs: 20000, maxAttempts: 3 })
})

test('mcp_manager_add keeps a new row enabled by default', async () => {
  const home = freshHome('dsh-mcp-')
  const { ctx, captured } = captureApply(home)
  const out = await captured.get('mcp_manager_add').execute({ serverName: 'defaulted', transport: 'stdio', command: 'echo' }, {})
  assert.equal(out, 'OK: added mcp-defaulted')
  const patch = ctx._files.get(PROFILE_PATCH(home))
  assert.doesNotMatch(patch, /disabled: true/)
  assert.doesNotMatch(patch, /catalogDescriptionMaxLength/)
  const listed = await call(ctx._route(), { op: 'mcpm-list', args: {} })
  const row = listed.json.rows.find((r) => r.id === 'mcp-defaulted')
  assert.equal(row.disabled, false)
  assert.equal(row.catalogDescriptionMaxLength, null)
})

test('mcp_manager_set_enabled includes the warning text from the result', async () => {
  const home = freshHome('dsh-mcp-')
  const pluginManager = {
    async listPlugins() { return [{ entryId: 'include:mcp-warn', patchId: 'mcp-warn', moduleName: MCP, enabled: true, fiberPhase: 'active' }] },
    async setPluginEnabled() { return { changed: true, application: 'restart-required' } },
  }
  const { ctx, captured } = captureApply(home, { services: { pluginManager } })
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'warn', transport: 'stdio', command: 'echo' } })
  const out = await captured.get('mcp_manager_set_enabled').execute({ id: 'mcp-warn', enabled: false }, {})
  assert.match(out, /^OK: mcp-warn now disabled/)
  assert.match(out, /\(restart required for this change\)/)
})

test('catalogDescriptionMaxLength round-trips, validates, defaults to omitted and appears in export', async () => {
  const home = freshHome('dsh-mcp-')
  const { ctx } = captureApply(home)
  const route = ctx._route()
  let result = await call(route, { op: 'mcpm-add', args: { serverName: 'cat1', transport: 'stdio', command: 'echo', catalogDescriptionMaxLength: 256 } })
  assert.equal(result.json.ok, true)
  assert.match(ctx._files.get(PROFILE_PATCH(home)), /catalogDescriptionMaxLength: 256/)
  let listed = await call(route, { op: 'mcpm-list', args: {} })
  let row = listed.json.rows.find((r) => r.id === 'mcp-cat1')
  assert.equal(row.catalogDescriptionMaxLength, 256)
  let exported = await call(route, { op: 'mcpm-export', args: {} })
  assert.equal(JSON.parse(exported.json.json).rows[0].catalogDescriptionMaxLength, 256)

  // The official default (160) is written as an omission, never as a literal.
  result = await call(route, { op: 'mcpm-edit', args: { id: 'mcp-cat1', serverName: 'cat1', transport: 'stdio', command: 'echo', catalogDescriptionMaxLength: 160 } })
  assert.equal(result.json.ok, true)
  assert.doesNotMatch(ctx._files.get(PROFILE_PATCH(home)), /catalogDescriptionMaxLength/)
  listed = await call(route, { op: 'mcpm-list', args: {} })
  row = listed.json.rows.find((r) => r.id === 'mcp-cat1')
  assert.equal(row.catalogDescriptionMaxLength, null)
  exported = await call(route, { op: 'mcpm-export', args: {} })
  assert.equal(JSON.parse(exported.json.json).rows[0].catalogDescriptionMaxLength, undefined)

  // A non-default value survives an unrelated edit that does not mention it.
  await call(route, { op: 'mcpm-edit', args: { id: 'mcp-cat1', serverName: 'cat1', transport: 'stdio', command: 'echo', catalogDescriptionMaxLength: 400 } })
  result = await call(route, { op: 'mcpm-edit', args: { id: 'mcp-cat1', serverName: 'cat1', transport: 'stdio', command: 'changed' } })
  assert.equal(result.json.ok, true)
  assert.match(ctx._files.get(PROFILE_PATCH(home)), /catalogDescriptionMaxLength: 400/)
  assert.match(ctx._files.get(PROFILE_PATCH(home)), /command: changed/)

  for (const bad of [3, 4.5, -1, 'abc']) {
    result = await call(route, { op: 'mcpm-edit', args: { id: 'mcp-cat1', serverName: 'cat1', transport: 'stdio', command: 'echo', catalogDescriptionMaxLength: bad } })
    assert.equal(result.json.ok, false, String(bad))
    assert.match(result.json.error, /catalogDescriptionMaxLength must be an integer between 4 and 1000000/)
  }
  result = await call(route, { op: 'mcpm-add', args: { serverName: 'catbad', transport: 'stdio', command: 'echo', catalogDescriptionMaxLength: 2 } })
  assert.equal(result.json.ok, false)
  assert.match(result.json.error, /catalogDescriptionMaxLength/)
  result = await call(route, { op: 'mcpm-add', args: { serverName: 'catdefault', transport: 'stdio', command: 'echo', catalogDescriptionMaxLength: 160 } })
  assert.equal(result.json.ok, true)
  assert.equal((ctx._files.get(PROFILE_PATCH(home)).match(/serverName: catdefault/g) || []).length, 1)
  const patch = ctx._files.get(PROFILE_PATCH(home))
  const catDefault = patch.slice(patch.indexOf('serverName: catdefault'))
  assert.doesNotMatch(catDefault, /catalogDescriptionMaxLength/)
})

test('explicit empty or null values clear optional numeric overrides on edit (A2 client payload contract)', async () => {
  const home = freshHome('dsh-mcp-')
  const { ctx } = captureApply(home)
  const route = ctx._route()
  let result = await call(route, {
    op: 'mcpm-add',
    args: {
      serverName: 'clearable', transport: 'stdio', command: 'echo',
      toolCallTimeoutMs: 12000, startupTimeoutMs: 30000, closeTimeoutMs: 8000, maxInstructionBytes: 4096,
      catalogDescriptionMaxLength: 300, toolLoading: 'on-demand',
      reconnect: { enabled: false, initialDelayMs: 1000, maxDelayMs: 20000, maxAttempts: 3 },
    },
  })
  assert.equal(result.json.ok, true)
  assert.match(ctx._files.get(PROFILE_PATCH(home)), /toolCallTimeoutMs: 12000/)

  // Keys absent: everything is retained.
  result = await call(route, { op: 'mcpm-edit', args: { id: 'mcp-clearable', serverName: 'clearable', transport: 'stdio', command: 'keep' } })
  assert.equal(result.json.ok, true)
  let patch = ctx._files.get(PROFILE_PATCH(home))
  for (const key of ['toolCallTimeoutMs: 12000', 'startupTimeoutMs: 30000', 'closeTimeoutMs: 8000', 'maxInstructionBytes: 4096', 'catalogDescriptionMaxLength: 300', 'toolLoading: on-demand', 'maxAttempts: 3']) {
    assert.ok(patch.includes(key), 'retained: ' + key)
  }

  // Explicit '' / null clears to default; reconnect.enabled: true drops the override.
  result = await call(route, {
    op: 'mcpm-edit',
    args: {
      id: 'mcp-clearable', serverName: 'clearable', transport: 'stdio', command: 'echo',
      toolCallTimeoutMs: '', startupTimeoutMs: null, closeTimeoutMs: '', maxInstructionBytes: '', catalogDescriptionMaxLength: null,
      toolLoading: 'eager', reconnect: { enabled: true, initialDelayMs: '', maxDelayMs: null, maxAttempts: '' },
    },
  })
  assert.equal(result.json.ok, true)
  patch = ctx._files.get(PROFILE_PATCH(home))
  for (const key of ['toolCallTimeoutMs', 'startupTimeoutMs', 'closeTimeoutMs', 'maxInstructionBytes', 'catalogDescriptionMaxLength', 'toolLoading', 'reconnect']) {
    assert.equal(patch.includes(key), false, 'cleared: ' + key)
  }
  const listed = await call(route, { op: 'mcpm-list', args: {} })
  const row = listed.json.rows.find((r) => r.id === 'mcp-clearable')
  assert.equal(row.toolCallTimeoutMs, null)
  assert.equal(row.startupTimeoutMs, null)
  assert.equal(row.closeTimeoutMs, null)
  assert.equal(row.maxInstructionBytes, null)
  assert.equal(row.catalogDescriptionMaxLength, null)
  assert.equal(row.toolLoading, 'eager')
  assert.equal(row.reconnect, null)
})

test('mcpm-export reports savedTo only after a successful save and keeps json when saving fails', async () => {
  const home = freshHome('dsh-mcp-')
  const { ctx } = captureApply(home)
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'expok', transport: 'stdio', command: 'echo' } })

  let result = await call(ctx._route(), { op: 'mcpm-export', args: {} })
  assert.equal(result.json.ok, true)
  const target = join(home, 'mcp-manager-export.json')
  assert.equal(result.json.savedTo, target)
  assert.equal(result.json.warning, undefined)
  assert.equal(ctx._files.get(target), result.json.json)
  assert.equal(JSON.parse(ctx._files.get(target)).rows[0].serverName, 'expok')

  const good = ctx.fs.writeText
  ctx.fs.writeText = async (path, content, ...rest) => {
    if (String(path) === target) throw new Error('disk full')
    return good(path, content, ...rest)
  }
  try {
    const before = ctx._files.get(target)
    result = await call(ctx._route(), { op: 'mcpm-export', args: { marker: 2 } })
    assert.equal(result.json.ok, true, 'export body is still returned')
    assert.equal(result.json.savedTo, null, 'no stale path after a failed write')
    assert.match(result.json.warning, /export was returned but could not be saved: disk full/)
    assert.equal(JSON.parse(result.json.json).rows[0].serverName, 'expok')
    assert.equal(ctx._files.get(target), before, 'existing file is not replaced')
  } finally {
    ctx.fs.writeText = good
  }
})

test('mcpm-export still includes expandTemplates and oauth (D1 decision)', async () => {
  const home = freshHome('dsh-mcp-')
  const files = new Map()
  const ctx = makeCtx(home, files)
  plugin.apply(ctx)
  ctx._files.set(PROFILE_PATCH(home), [
    '- insert:',
    '    - id: mcp-auth',
    '      name: "@deepseek-ai/dsh-mcp-client"',
    '      config:',
    '        serverName: auth',
    '        transport: streamable-http',
    '        url: https://mcp.example.com/mcp',
    '        headers:',
    '          Authorization: "Bearer ${credential:MCP_TOKEN}"',
    '        expandTemplates: true',
    '        oauth:',
    '          clientId: my-client',
    '',
  ].join('\n'))
  const result = await call(ctx._route(), { op: 'mcpm-export', args: {} })
  assert.equal(result.json.ok, true)
  const row = JSON.parse(result.json.json).rows.find((r) => r.id === 'mcp-auth')
  assert.ok(row)
  assert.equal(row.expandTemplates, true)
  assert.deepEqual(row.oauth, { clientId: 'my-client' })
  assert.match(JSON.stringify(row), /\$\{credential:MCP_TOKEN\}/)
})

// Drive the real route handler with caller-supplied raw body chunks.
async function callRawChunks(route, chunks, headers = {}) {
  const on = new Map()
  const req = {
    method: 'POST',
    headers: { 'x-dsh-plugin': 'dsh-mcp-manager', ...headers },
    on(event, cb) { on.set(event, cb) },
  }
  const res = {
    status: 200,
    bodyText: '',
    writeHead(code) { this.status = code },
    end(value) { this.bodyText = value || '' },
  }
  const pending = route.handler(req, res)
  for (const chunk of chunks) {
    if (on.get('error') && chunk instanceof Error) { on.get('error')(chunk); continue }
    on.get('data')?.(chunk)
  }
  if (!chunks.some((chunk) => chunk instanceof Error)) on.get('end')?.()
  await pending
  return { status: res.status, json: res.bodyText ? JSON.parse(res.bodyText) : null }
}

test('request body decoding preserves multibyte UTF-8 split across Buffer chunks', async () => {
  const home = freshHome('dsh-mcp-')
  const { ctx } = captureApply(home)
  const route = ctx._route()
  const cwd = 'F:/项目/工作 目录/中文🚀'
  const body = JSON.stringify({ op: 'mcpm-add', args: { serverName: 'utf8chunks', transport: 'stdio', command: 'echo 你好', cwd } })
  const bytes = Buffer.from(body, 'utf8')
  const marker = Buffer.from('项目', 'utf8')
  const at = bytes.indexOf(marker)
  assert.ok(at > 0)
  // Split inside a 3-byte character and again inside the 4-byte emoji.
  const emoji = bytes.indexOf(Buffer.from('🚀', 'utf8'))
  assert.ok(emoji > 0)
  const cuts = [0, at + 1, at + 2, at + 5, emoji + 1, emoji + 2, emoji + 3, bytes.length]
  const chunks = []
  for (let i = 0; i + 1 < cuts.length; i++) chunks.push(bytes.subarray(cuts[i], cuts[i + 1]))
  // Naive per-chunk String(chunk) decoding would corrupt these boundaries.
  const result = await callRawChunks(route, chunks)
  assert.equal(result.json.ok, true)
  const listed = await call(route, { op: 'mcpm-list', args: {} })
  const row = listed.json.rows.find((r) => r.id === 'mcp-utf8chunks')
  assert.equal(row.cwd, cwd)
  assert.equal(row.command, 'echo 你好')
})

test('request body byte cap still applies across many small Buffer chunks (and string chunks still work)', async () => {
  const home = freshHome('dsh-mcp-')
  const { ctx } = captureApply(home)
  const route = ctx._route()
  const prefix = '{"op":"mcpm-import","args":{"json":"'
  const suffix = '"}}'
  const chunk = Buffer.from('中'.repeat(100 * 1024) + '') // 300 KB of UTF-8 per chunk
  assert.equal(chunk.length, 300 * 1024)
  // prefix counts too, but 4 chunks already exceed 1 MiB.
  const result = await callRawChunks(route, [Buffer.from(prefix, 'utf8'), chunk, chunk, chunk, chunk, Buffer.from(suffix, 'utf8')])
  assert.equal(result.json.ok, false)
  assert.match(result.json.error, /请求体过大/)

  // Plain string chunks (legacy fake request) decode as UTF-8 too.
  const text = JSON.stringify({ op: 'mcpm-add', args: { serverName: 'stringchunk', transport: 'stdio', command: 'echo', cwd: 'F:/中文 路径' } })
  const half = Math.floor(text.length / 2)
  const ok = await callRawChunks(route, [text.slice(0, half), text.slice(half)])
  assert.equal(ok.json.ok, true)
  const listed = await call(route, { op: 'mcpm-list', args: {} })
  assert.equal(listed.json.rows.find((r) => r.id === 'mcp-stringchunk').cwd, 'F:/中文 路径')
})

test('single-line args: quote grouping keeps spaces and commas inside one argument', async () => {
  const home = freshHome('dsh-mcp-')
  const { ctx } = captureApply(home)
  const route = ctx._route()
  let result = await call(route, {
    op: 'mcpm-add',
    args: { serverName: 'quoted1', transport: 'stdio', command: 'tool', args: '--cwd "F:/my dir" --workspace \'F:/other dir\' --flag --x="a,b c"' },
  })
  assert.equal(result.json.ok, true)
  let listed = await call(route, { op: 'mcpm-list', args: {} })
  assert.deepEqual(listed.json.rows.find((r) => r.id === 'mcp-quoted1').args,
    ['--cwd', 'F:/my dir', '--workspace', 'F:/other dir', '--flag', '--x=a,b c'])

  // Adjacent quoted and unquoted pieces concatenate into one token.
  result = await call(route, {
    op: 'mcpm-add',
    args: { serverName: 'quoted2', transport: 'stdio', command: 'tool', args: 'pre"mid dle"post,a"b,c"d "--lead" \'single\' "" tail"x y"' },
  })
  assert.equal(result.json.ok, true)
  listed = await call(route, { op: 'mcpm-list', args: {} })
  assert.deepEqual(listed.json.rows.find((r) => r.id === 'mcp-quoted2').args,
    ['premid dlepost', 'ab,cd', '--lead', 'single', '', 'tailx y'])
})

test('single-line args: legacy separators and Windows paths still behave, quotes support escapes', async () => {
  const home = freshHome('dsh-mcp-')
  const { ctx } = captureApply(home)
  const route = ctx._route()
  let result = await call(route, {
    op: 'mcpm-add',
    args: { serverName: 'legacy', transport: 'stdio', command: 'tool', args: 'a b,c   d,\te\t' },
  })
  assert.equal(result.json.ok, true)
  let listed = await call(route, { op: 'mcpm-list', args: {} })
  assert.deepEqual(listed.json.rows.find((r) => r.id === 'mcp-legacy').args, ['a', 'b', 'c', 'd', 'e'])

  // Raw value: --msg "say \"hi\"" 'it\'s' "F:\my dir" "C:\\tools" plain\path "unterminated arg
  const raw = '--msg "say \\"hi\\"" \'it\\\'s\' "F:\\my dir" "C:\\\\tools" plain\\path "unterminated arg'
  assert.equal(raw, '--msg "say \\"hi\\"" \'it\\\'s\' "F:\\my dir" "C:\\\\tools" plain\\path "unterminated arg')
  result = await call(route, { op: 'mcpm-add', args: { serverName: 'escapes', transport: 'stdio', command: 'tool', args: raw } })
  assert.equal(result.json.ok, true)
  listed = await call(route, { op: 'mcpm-list', args: {} })
  assert.deepEqual(listed.json.rows.find((r) => r.id === 'mcp-escapes').args,
    ['--msg', 'say "hi"', "it's", 'F:\\my dir', 'C:\\tools', 'plain\\path', 'unterminated arg'])
})

test('multi-line args stay one argument per line, verbatim except trim and one trailing comma', async () => {
  const home = freshHome('dsh-mcp-')
  const { ctx } = captureApply(home)
  let result = await call(ctx._route(), {
    op: 'mcpm-add',
    args: { serverName: 'lines', transport: 'stdio', command: 'tool', args: '  --cwd "F:/my dir" ,\r\nF:/plain path/with spaces,\r\n\r\n--flag,\r\n' },
  })
  assert.equal(result.json.ok, true)
  const listed = await call(ctx._route(), { op: 'mcpm-list', args: {} })
  assert.deepEqual(listed.json.rows.find((r) => r.id === 'mcp-lines').args,
    ['--cwd "F:/my dir"', 'F:/plain path/with spaces', '--flag'])
})

// Fake pluginManager whose enabled state / fiber phase is driven by setPluginEnabled.
function restartHarness(initial, onToggle) {
  const state = { ...initial }
  const calls = []
  const manager = {
    async listPlugins() {
      return [{ entryId: 'include:mcp-rst', patchId: 'mcp-rst', moduleName: MCP, enabled: state.enabled, fiberPhase: state.phase }]
    },
    async setPluginEnabled(id, enabled) {
      calls.push([id, enabled])
      return onToggle(state, enabled)
    },
  }
  return { manager, calls, state }
}

test('mcpm-restart warns instead of claiming success while the fiber is still loading', async () => {
  const home = freshHome('dsh-mcp-')
  const { manager, calls, state } = restartHarness({ enabled: true, phase: 'active' }, (s, enabled) => {
    s.enabled = enabled
    s.phase = enabled ? 'loading' : 'unloading'
    return { changed: true, application: 'applied' }
  })
  const { ctx } = captureApply(home, { services: { pluginManager: manager } })
  let ticks = 0
  ctx.timeout = async () => { ticks++ }
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'rst', transport: 'stdio', command: 'echo' } })
  const started = Date.now()
  const result = await call(ctx._route(), { op: 'mcpm-restart', args: { id: 'mcp-rst' } })
  const elapsed = Date.now() - started
  assert.equal(result.json.ok, true)
  assert.equal(result.json.warning, 'loader did not report the service as active within 5 seconds')
  assert.deepEqual(calls, [['include:mcp-rst', false], ['include:mcp-rst', true]])
  assert.equal(state.enabled, true)
  assert.equal(state.phase, 'loading')
  assert.ok(ticks > 0 && ticks <= 21, `waited on the injected timer (${ticks} ticks)`)
  assert.ok(elapsed < 2000, `timeout is simulated without wall-clock sleep (${elapsed} ms)`)
})

test('mcpm-restart succeeds once the enabled row reports fiberPhase active', async () => {
  const home = freshHome('dsh-mcp-')
  const { manager, calls } = restartHarness({ enabled: true, phase: 'active' }, (s, enabled) => {
    s.enabled = enabled
    s.phase = enabled ? 'active' : 'unloading'
    return { changed: true, application: 'applied' }
  })
  const { ctx, captured } = captureApply(home, { services: { pluginManager: manager } })
  let ticks = 0
  ctx.timeout = async () => { ticks++ }
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'rst', transport: 'stdio', command: 'echo' } })
  const result = await call(ctx._route(), { op: 'mcpm-restart', args: { id: 'mcp-rst' } })
  assert.equal(result.json.ok, true)
  assert.equal(result.json.warning, undefined)
  assert.deepEqual(calls, [['include:mcp-rst', false], ['include:mcp-rst', true]])
  assert.equal(ticks, 0, 'no waiting needed when both transitions settle immediately')
  const text = await captured.get('mcp_manager_restart').execute({ id: 'mcp-rst' }, {})
  assert.equal(text, 'OK: mcp-rst restarted')
})

test('mcpm-restart returns the restart-required warning immediately without waiting', async () => {
  const home = freshHome('dsh-mcp-')
  const { manager, calls, state } = restartHarness({ enabled: true, phase: 'active' }, (s, enabled) => {
    s.enabled = enabled
    s.phase = enabled ? 'loading' : 'unloading'
    return { changed: true, application: enabled ? 'restart-required' : 'applied' }
  })
  const { ctx } = captureApply(home, { services: { pluginManager: manager } })
  let ticks = 0
  ctx.timeout = async () => { ticks++ }
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'rst', transport: 'stdio', command: 'echo' } })
  const result = await call(ctx._route(), { op: 'mcpm-restart', args: { id: 'mcp-rst' } })
  assert.equal(result.json.ok, true)
  assert.equal(result.json.warning, 'restart required for this change')
  assert.deepEqual(calls, [['include:mcp-rst', false], ['include:mcp-rst', true]])
  assert.equal(state.phase, 'loading')
  assert.equal(ticks, 0, 'restart-required never enters the active wait')
})

test('mcpm-restart still enables a disabled row and waits for it to become active (D2)', async () => {
  const home = freshHome('dsh-mcp-')
  const { manager, calls } = restartHarness({ enabled: false, phase: null }, (s, enabled) => {
    s.enabled = enabled
    s.phase = enabled ? 'active' : null
    return { changed: true, application: 'applied' }
  })
  const { ctx } = captureApply(home, { services: { pluginManager: manager } })
  await call(ctx._route(), { op: 'mcpm-add', args: { serverName: 'rst', transport: 'stdio', command: 'echo' } })
  const result = await call(ctx._route(), { op: 'mcpm-restart', args: { id: 'mcp-rst' } })
  assert.equal(result.json.ok, true)
  assert.equal(result.json.warning, undefined)
  assert.deepEqual(calls, [['include:mcp-rst', true]], 'a disabled row is only enabled, never toggled off first')
})
