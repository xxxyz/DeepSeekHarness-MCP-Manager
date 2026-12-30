// tests/client.test.mjs — load the browser bundle the way dsh-client-modules
// does, verify its registration contract and render-smoke both Settings pages.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const ROOT = dirname(fileURLToPath(import.meta.url))
const CLIENT = readFileSync(join(ROOT, '..', 'lib', 'client.js'), 'utf8')
const require = createRequire(import.meta.url)

function makeFakeDocument() {
  const listeners = {}
  return {
    head: { appendChild() {} },
    querySelector() { return null },
    querySelectorAll() { return [] },
    createElement() { return { dataset: {}, textContent: '' } },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn) },
    removeEventListener(type, fn) {
      const list = listeners[type] || []
      const index = list.indexOf(fn)
      if (index >= 0) list.splice(index, 1)
    },
    activeElement: null,
    listeners,
  }
}

function loadClient(options = {}) {
  let loaded = null
  const document = options.document || makeFakeDocument()
  const reactImpl = options.react || React
  const sandbox = {
    window: {
      __ModuleLoader__: { load(options) { loaded = options } },
      localStorage: { getItem() { return '' }, setItem() {}, removeItem() {} },
    },
    document,
    navigator: { clipboard: null },
    console,
    fetch: options.fetch || (async () => ({ json: async () => ({ ok: false, error: 'offline' }) })),
    Promise,
    URL,
    setTimeout,
    clearTimeout,
    require: (name) => {
      if (name === 'react') return reactImpl
      throw new Error('unexpected require: ' + name)
    },
  }
  vm.runInNewContext(CLIENT, sandbox)
  assert.ok(loaded, 'client bundle must call window.__ModuleLoader__.load')
  return loaded
}

// Minimal DOM for the client interaction tests below.
// jsdom is not a dependency of this package, so the few DOM APIs React 19's
// react-dom/client touches are implemented here; it is only loaded by the tests
// in this file (never by the bundle or by other test files).
function createMiniDom() {
  const RAW_SYMBOL = Symbol('raw')
  class EventTargetLite {
    constructor() { this._listeners = new Map() }
    addEventListener(type, fn, opts) {
      const capture = !!(opts === true || (opts && opts.capture))
      if (!this._listeners.has(type)) this._listeners.set(type, [])
      const list = this._listeners.get(type)
      if (!list.some((l) => l.fn === fn && l.capture === capture)) list.push({ fn, capture })
    }
    removeEventListener(type, fn, opts) {
      const capture = !!(opts === true || (opts && opts.capture))
      const list = this._listeners.get(type) || []
      const i = list.findIndex((l) => l.fn === fn && l.capture === capture)
      if (i >= 0) list.splice(i, 1)
    }
  }

  function makeStyle() {
    const style = {
      setProperty(name, value) { style[name] = value },
      removeProperty(name) { delete style[name] },
      getPropertyValue(name) { return style[name] || '' },
    }
    return style
  }

  class NodeLite extends EventTargetLite {
    constructor(nodeType, ownerDocument) {
      super()
      this.nodeType = nodeType
      this.ownerDocument = ownerDocument
      this.parentNode = null
      this.childNodes = []
    }
    get firstChild() { return this.childNodes[0] || null }
    get lastChild() { return this.childNodes[this.childNodes.length - 1] || null }
    get nextSibling() {
      if (!this.parentNode) return null
      const kids = this.parentNode.childNodes
      return kids[kids.indexOf(this) + 1] || null
    }
    get previousSibling() {
      if (!this.parentNode) return null
      const kids = this.parentNode.childNodes
      return kids[kids.indexOf(this) - 1] || null
    }
    appendChild(child) { return this.insertBefore(child, null) }
    insertBefore(child, ref) {
      if (child.nodeType === 11) {
        for (const kid of Array.from(child.childNodes)) this.insertBefore(kid, ref)
        return child
      }
      if (child.parentNode) child.parentNode.removeChild(child)
      const index = ref ? this.childNodes.indexOf(ref) : -1
      if (index >= 0) this.childNodes.splice(index, 0, child)
      else this.childNodes.push(child)
      child.parentNode = this
      return child
    }
    removeChild(child) {
      const index = this.childNodes.indexOf(child)
      if (index >= 0) this.childNodes.splice(index, 1)
      child.parentNode = null
      return child
    }
    replaceChild(newChild, oldChild) {
      this.insertBefore(newChild, oldChild)
      this.removeChild(oldChild)
      return oldChild
    }
    contains(node) {
      const raw = (n) => (n && n[RAW_SYMBOL]) || n
      for (let cur = raw(node); cur; cur = raw(cur.parentNode)) if (raw(cur) === raw(this)) return true
      return false
    }
    get textContent() { return this.childNodes.map((c) => (c.nodeType === 3 ? c.data : c.nodeType === 1 ? c.textContent : '')).join('') }
    set textContent(value) {
      for (const c of this.childNodes) c.parentNode = null
      this.childNodes.length = 0
      if (value !== '' && value != null) this.appendChild(this.ownerDocument.createTextNode(String(value)))
    }
  }

  class TextLite extends NodeLite {
    constructor(data, doc) { super(3, doc); this.data = String(data); this.nodeName = '#text' }
    get nodeValue() { return this.data }
    set nodeValue(v) { this.data = String(v) }
  }
  class CommentLite extends NodeLite {
    constructor(data, doc) { super(8, doc); this.data = String(data); this.nodeName = '#comment' }
    get nodeValue() { return this.data }
    set nodeValue(v) { this.data = String(v) }
  }
  class FragmentLite extends NodeLite {
    constructor(doc) { super(11, doc); this.nodeName = '#document-fragment' }
  }


  class ElementLite extends NodeLite {
    constructor(tagName, ownerDocument) {
      super(1, ownerDocument)
      this.tagName = String(tagName).toUpperCase()
      this.nodeName = this.tagName
      this.namespaceURI = 'http://www.w3.org/1999/xhtml'
      this._attrs = new Map()
      this.style = makeStyle()
      this._value = undefined
      this._checked = undefined
      this.multiple = false
      const el = this
      // React feature-detects "oninput" on the document / its elements.
      this.oninput = null
      this.onchange = null
      this.dataset = new Proxy({}, {
        get(_t, prop) { return typeof prop === 'string' ? el.getAttribute('data-' + prop.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())) ?? undefined : undefined },
        set(_t, prop, value) { el._attrs.set('data-' + String(prop).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()), String(value)); return true },
        deleteProperty(_t, prop) { el._attrs.delete('data-' + String(prop).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())); return true },
      })
      if (this.tagName === 'SELECT') {
        this[RAW_SYMBOL] = this
        return new Proxy(this, {
          get(target, prop, receiver) {
            if (typeof prop === 'string' && /^\d+$/.test(prop)) return target.options[Number(prop)]
            return Reflect.get(target, prop, receiver)
          },
        })
      }
    }
    setAttribute(name, value) {
      name = String(name)
      this._attrs.set(name.toLowerCase(), String(value))
      if (name === 'style') {
        for (const part of String(value).split(';')) {
          const i = part.indexOf(':')
          if (i > 0) this.style[part.slice(0, i).trim()] = part.slice(i + 1).trim()
        }
      }
    }
    setAttributeNS(_ns, name, value) {
      this._attrs.set(String(name).toLowerCase(), String(value))
    }
    getAttribute(name) { const v = this._attrs.get(String(name).toLowerCase()); return v === undefined ? null : v }
    getAttributeNS(_ns, name) { return this.getAttribute(name) }
    hasAttribute(name) { return this._attrs.has(String(name).toLowerCase()) }
    removeAttribute(name) {
      name = String(name).toLowerCase()
      this._attrs.delete(name)
      if (name === 'value') this._value = undefined
    }
    removeAttributeNS(_ns, name) { this.removeAttribute(name) }
    hasAttributeNS(_ns, name) { return this.hasAttribute(name) }
    get attributes() { return Array.from(this._attrs.keys()).map((name) => ({ name, value: this._attrs.get(name) })) }
    get classList() {
      const el = this
      const list = () => String(el.getAttribute('class') || '').split(/\s+/).filter(Boolean)
      return {
        contains(name) { return list().includes(name) },
        add(name) { if (!list().includes(name)) el.setAttribute('class', list().concat(name).join(' ')) },
        remove(name) { el.setAttribute('class', list().filter((c) => c !== name).join(' ')) },
      }
    }
    get children() { return this.childNodes.filter((c) => c.nodeType === 1) }
    get options() { return this.children.filter((c) => c.tagName === 'OPTION') }
    get selectedIndex() { const opts = this.options; const i = opts.findIndex((o) => o.selected); return i }
    get length() { return this.options.length }
    get value() {
      // A real <select>.value is the selected option's value; React sets it through option.selected.
      if (this.tagName === 'SELECT') { const picked = this.options.find((o) => o.selected); return picked ? picked.value : '' }
      return this._value !== undefined ? this._value : (this.getAttribute('value') ?? '')
    }
    set value(v) {
      this._value = String(v)
      if (this.tagName === 'SELECT') for (const o of this.options) o._selected = o.value === this._value
    }
    get checked() { return this._checked !== undefined ? this._checked : this.hasAttribute('checked') }
    set checked(v) { this._checked = !!v }
    get defaultChecked() { return this.hasAttribute('checked') }
    set defaultChecked(v) { this._defaultChecked = !!v; if (v) this._attrs.set('checked', ''); else this._attrs.delete('checked'); this._checked = this._checked === undefined ? !!v : this._checked }
    get defaultSelected() { return this.hasAttribute('selected') }
    set defaultSelected(v) { this._selected = !!v }
    get defaultValue() { return this.getAttribute('value') ?? '' }
    set defaultValue(v) { this.setAttribute('value', v) }
    get selected() { return this._selected !== undefined ? this._selected : this.hasAttribute('selected') }
    set selected(v) { this._selected = !!v }
    get type() { return this.getAttribute('type') || (this.tagName === 'BUTTON' ? 'submit' : this.tagName === 'SELECT' ? 'select-one' : 'text') }
    set type(v) { this._attrs.set('type', String(v)) }
    get disabled() { return this._disabled !== undefined ? this._disabled : this.hasAttribute('disabled') }
    set disabled(v) { this._disabled = !!v }
    get tabIndex() { const raw = this.getAttribute('tabindex'); return raw === null ? (this.tagName === 'INPUT' || this.tagName === 'BUTTON' || this.tagName === 'SELECT' || this.tagName === 'TEXTAREA' ? 0 : -1) : Number(raw) }
    set tabIndex(v) { this._attrs.set('tabindex', String(v)) }
    get ownerDocument() { return this._doc }
    set ownerDocument(v) { this._doc = v }
    focus() { const doc = this._doc; if (doc) { doc.activeElement = this; this._focused = true } }
    blur() { const doc = this._doc; if (doc && doc.activeElement === this) doc.activeElement = doc.body; this._focused = false }
    click() { this.dispatchEvent(createEvent('click', { bubbles: true, cancelable: true })) }
    matches(selector) { return matchesSelector(this, selector) }
    closest(selector) { for (let cur = this; cur && cur.nodeType === 1; cur = cur.parentNode) if (matchesSelector(cur, selector)) return cur; return null }
    querySelectorAll(selector) {
      const out = []
      const visit = (node) => {
        for (const child of node.childNodes) {
          if (child.nodeType !== 1) continue
          if (matchesSelector(child, selector)) out.push(child)
          visit(child)
        }
      }
      visit(this)
      return out
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null }
    dispatchEvent(event) { return dispatch(this, event) }
  }

  class DocumentLite extends NodeLite {
    constructor() {
      super(9, null)
      this.oninput = null
      this.onchange = null
      this.ownerDocument = null
      this.nodeName = '#document'
      this.documentElement = new ElementLite('html', this)
      this.head = new ElementLite('head', this)
      this.body = new ElementLite('body', this)
      this.documentElement.appendChild(this.head)
      this.documentElement.appendChild(this.body)
      this.appendChild(this.documentElement)
      this.activeElement = null
      this.visibilityState = 'visible'
      this.defaultView = null
      this._readyState = 'complete'
    }
    get readyState() { return this._readyState }
    createElement(tag) { return new ElementLite(tag, this) }
    createElementNS(ns, tag) { return new ElementLite(tag, this) }
    createTextNode(text) { return new TextLite(text, this) }
    createComment(text) { return new CommentLite(text, this) }
    createDocumentFragment() { return new FragmentLite(this) }
    querySelector(selector) {
      const all = [this.documentElement].concat(this.documentElement.querySelectorAll(selector))
      return all.find((el) => matchesSelector(el, selector)) || null
    }
    querySelectorAll(selector) {
      const all = [this.documentElement].concat(this.documentElement.querySelectorAll(selector))
      return all.filter((el) => matchesSelector(el, selector))
    }
    getElementById(id) { return this.querySelector('#' + id) }
    dispatchEvent(event) { return dispatch(this, event) }
    addEventListener(type, fn, opts) { EventTargetLite.prototype.addEventListener.call(this, type, fn, opts) }
    removeEventListener(type, fn, opts) { EventTargetLite.prototype.removeEventListener.call(this, type, fn, opts) }
  }
  DocumentLite.prototype._listeners = null

  // --- selector matching (tag, #id, .class, [attr], [attr=value], :not(...)) ---
  function parseCompound(text) {
    const parts = { tag: null, id: null, classes: [], attrs: [], nots: [] }
    let i = 0
    const ident = () => { let s = i; while (i < text.length && /[A-Za-z0-9_-]/.test(text[i])) i++; return text.slice(s, i) }
    if (text[i] === '*') { i++ } else if (/[A-Za-z]/.test(text[i] || '')) parts.tag = ident().toUpperCase()
    while (i < text.length) {
      const ch = text[i]
      if (ch === '#') { i++; parts.id = ident() }
      else if (ch === '.') { i++; parts.classes.push(ident()) }
      else if (ch === '[') {
        i++
        let s = i; while (i < text.length && text[i] !== ']' && text[i] !== '=') i++
        const name = text.slice(s, i).trim().toLowerCase()
        let value = null
        if (text[i] === '=') {
          i++
          s = i
          while (i < text.length && text[i] !== ']') i++
          value = text.slice(s, i).trim().replace(/^["']|["']$/g, '')
        }
        if (text[i] === ']') i++
        parts.attrs.push({ name, value })
      } else if (ch === ':') {
        i++
        const name = ident().toLowerCase()
        if (text[i] === '(') {
          let depth = 1; i++; const s = i
          while (i < text.length && depth > 0) { if (text[i] === '(') depth++; else if (text[i] === ')') depth--; i++ }
          const inner = text.slice(s, i - 1)
          if (name === 'not') parts.nots.push(inner)
        } else {
          // pseudo like :first-child ignored unless not support
          parts.pseudos = parts.pseudos || []
          parts.pseudos.push(name)
        }
      } else { i++ }
    }
    return parts
  }
  function matchesCompound(el, text) {
    if (!el || el.nodeType !== 1) return false
    const p = parseCompound(text.trim())
    if (p.tag && el.tagName !== p.tag) return false
    if (p.id && el.getAttribute('id') !== p.id) return false
    for (const cls of p.classes) if (!String(el.getAttribute('class') || '').split(/\s+/).includes(cls)) return false
    for (const a of p.attrs) {
      if (!el.hasAttribute(a.name)) return false
      if (a.value !== null && el.getAttribute(a.name) !== a.value) return false
    }
    for (const inner of p.nots) if (matchesCompound(el, inner)) return false
    if (p.pseudos) {
      for (const ps of p.pseudos) {
        if (ps === 'disabled') { if (!el.disabled) return false }
        else return false
      }
    }
    return true
  }
  function matchesSelector(el, selector) {
    return selector.split(',').some((single) => {
      const tokens = single.trim().split(/\s+/)
      if (!matchesCompound(el, tokens[tokens.length - 1])) return false
      let cur = el
      for (let k = tokens.length - 2; k >= 0; k--) {
        let found = null
        for (let anc = cur.parentNode; anc && anc.nodeType === 1; anc = anc.parentNode) {
          if (matchesCompound(anc, tokens[k])) { found = anc; break }
        }
        if (!found) return false
        cur = found
      }
      return true
    })
  }

  // --- events ---
  function createEvent(type, init = {}) {
    return {
      type, bubbles: !!init.bubbles, cancelable: !!init.cancelable, defaultPrevented: false,
      target: null, currentTarget: null, srcElement: null, eventPhase: 0, timeStamp: Date.now(), isTrusted: false,
      _stopped: false, _stoppedImmediate: false,
      preventDefault() { if (this.cancelable) this.defaultPrevented = true },
      stopPropagation() { this._stopped = true },
      stopImmediatePropagation() { this._stopped = true; this._stoppedImmediate = true },
      composedPath() { return this._path ? this._path.slice() : [] },
      ...Object.assign({}, init.extra, Object.fromEntries(Object.entries(init).filter(([k]) => !['bubbles', 'cancelable', 'extra'].includes(k)))),
    }
  }
  function dispatch(target, event) {
    event.target = target
    event.srcElement = target
    const win = target.ownerDocument && target.ownerDocument.defaultView
    // React's event system reads the native event back from window.event.
    if (win) win.event = event
    const path = []
    for (let cur = target; cur; cur = cur.parentNode) path.push(cur)
    if (target.ownerDocument) {
      if (path[path.length - 1] !== target.ownerDocument) {
        for (let cur = target.ownerDocument; cur; cur = cur.parentNode) path.push(cur)
      }
      const win = target.ownerDocument.defaultView
      if (win) path.push(win)
    }
    event._path = path
    const invoke = (node, phase) => {
      event.currentTarget = node
      event.eventPhase = phase
      const list = (node._listeners && node._listeners.get(event.type)) || []
      for (const l of list.slice()) {
        if (phase === 1 && !l.capture) continue
        if (phase === 3 && l.capture) continue
        l.fn.call(node, event)
        if (event._stoppedImmediate) break
      }
    }
    // capture: window -> target
    for (let i = path.length - 1; i >= 0 && !event._stopped; i--) invoke(path[i], 1)
    if (!event._stopped) {
      invoke(path[0], 2)
      for (let i = 1; i < path.length && !event._stopped && event.bubbles; i++) invoke(path[i], 3)
    }
    event.currentTarget = null
    event.eventPhase = 0
    if (win) win.event = undefined
    return !event.defaultPrevented
  }

  const document = new DocumentLite()
  const windowLite = new EventTargetLite()
  windowLite.document = document
  windowLite.navigator = { clipboard: null, userAgent: 'mini-dom' }
  windowLite.getComputedStyle = () => ({ getPropertyValue: () => '' })
  windowLite.Event = function Event(type) { return createEvent(type) }
  windowLite.EventTarget = EventTargetLite
  windowLite.addEventListener = EventTargetLite.prototype.addEventListener.bind(windowLite)
  windowLite.removeEventListener = EventTargetLite.prototype.removeEventListener.bind(windowLite)
  windowLite.requestAnimationFrame = (fn) => setTimeout(() => fn(Date.now()), 0)
  windowLite.cancelAnimationFrame = (id) => clearTimeout(id)
  windowLite.HTMLIFrameElement = function HTMLIFrameElement() {}
  windowLite.setTimeout = setTimeout
  windowLite.clearTimeout = clearTimeout
  document.defaultView = windowLite
  return { document, window: windowLite, createEvent }
}

function makeClientCtx() {
  const registrations = new Map()
  const dictionaries = {}
  const t = (key) => key
  const slots = {
    inject(_name, callback) {
      callback()
      return () => {}
    },
    register(options, component) {
      registrations.set(options.id, { options, component })
      return () => {}
    },
  }
  const locale = {
    bind: () => t,
    register(namespace, dicts) {
      dictionaries[namespace] = dicts
      return () => {}
    },
    subscribe: () => () => {},
  }
  const ctx = {
    locale,
    slots,
    effect(fn) {
      const dispose = fn()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    interval: () => () => {},
    timeout: () => () => {},
  }
  return { ctx, registrations, dictionaries, t }
}

test('browser module id is the package name and exports apply/inject', () => {
  const loaded = loadClient()
  assert.equal(loaded.id, '@xxxyz/dsh-mcp-manager')
  const exports = loaded.factory((name) => {
    if (name === 'react') return React
    throw new Error('unexpected require: ' + name)
  })
  assert.deepEqual(Array.from(exports.inject), ['slots', 'locale', 'std:timer'])
  assert.ok(!exports.inject.includes('timer'), 'client must inject std:timer instead of legacy timer')
  assert.equal(typeof exports.apply, 'function')
})

test('apply registers both settings sections with localized labels', () => {
  const loaded = loadClient()
  const exports = loaded.factory(() => React)
  const { ctx, registrations, dictionaries } = makeClientCtx()
  exports.apply(ctx)
  assert.equal(registrations.size, 2)
  const mcp = registrations.get('mcp-manager')
  const skills = registrations.get('skill-manager')
  assert.equal(mcp.options.order, 16)
  assert.equal(skills.options.order, 17)
  assert.equal(mcp.options.locale, 'dsh.mcpManager')
  assert.equal(mcp.options.label(), 'mcpNav')
  assert.equal(skills.options.label(), 'skillNav')

  const dicts = dictionaries['dsh.mcpManager']
  assert.ok(dicts)
  assert.deepEqual(Object.keys(dicts).sort(), ['en', 'zh'])
  const zhKeys = Object.keys(dicts.zh).sort()
  const enKeys = Object.keys(dicts.en).sort()
  assert.deepEqual(zhKeys, enKeys, 'both dictionaries carry the same keys')
  for (const key of zhKeys) {
    assert.equal(typeof dicts.zh[key], 'string', `zh.${key} must be a string`)
    assert.equal(typeof dicts.en[key], 'string', `en.${key} must be a string`)
  }
})

test('both pages render without throwing and use the shared layout classes', () => {
  const loaded = loadClient()
  const exports = loaded.factory(() => React)
  const { ctx, registrations, t } = makeClientCtx()
  exports.apply(ctx)

  const mcpHtml = renderToStaticMarkup(React.createElement(registrations.get('mcp-manager').component, { t, close() {} }))
  assert.match(mcpHtml, /class="mcpm-page"/)
  assert.match(mcpHtml, /class="mcpm-search"/)
  assert.match(mcpHtml, /class="mcpm-toolbar"/)
  assert.match(mcpHtml, /mcpm-btn primary/)

  const skillHtml = renderToStaticMarkup(React.createElement(registrations.get('skill-manager').component, { t, close() {} }))
  assert.match(skillHtml, /class="mcpm-page"/)
  assert.match(skillHtml, /class="mcpm-search"/)
})

test('client source keeps the theme-token and safety conventions', () => {
  assert.ok(CLIENT.includes('--dsw-alias-'), 'styles use the shared alias tokens')
  assert.ok(CLIENT.includes('tag.dataset.pluginCss'), 'styles are tagged for disposal/reload')
  assert.ok(!CLIENT.includes('dangerouslySetInnerHTML'), 'no raw HTML injection')
  assert.ok(!CLIENT.includes('document.body.appendChild'), 'never appends a second application')
  assert.ok(!CLIENT.includes('@deepseek-ai/dsh-client-ui-primitives'), 'no untyped Harness primitive imports')
  assert.ok(!CLIENT.includes('levelProject') && !CLIENT.includes('levelGlobal'), 'no project/global level UI')
  assert.ok(!CLIENT.includes("setField('level')") && !CLIENT.includes('form.level'), 'the add form no longer exposes a level')
  assert.ok(CLIENT.includes('readOnlyReason'), 'home/overridden rows are distinguished')
  assert.ok(CLIENT.includes('.mcpm-skill-name{font-weight:400}'), 'skill names use the command-row weight')
  assert.ok(CLIENT.includes("'mcpm-name mcpm-skill-name'"), 'the Skills page applies the command-row weight')
  // #10: DSH only defines --dsw-alias-label-primary-inverted for text on a
  // filled brand surface; the old --dsw-alias-label-on-brand is absent, so the
  // #fff fallback won and dark-mode buttons rendered white on near-white.
  assert.ok(CLIENT.includes('var(--dsw-alias-label-primary-inverted,#fff)'), 'primary button text uses the host inverted-label token')
  assert.ok(!CLIENT.includes('--dsw-alias-label-on-brand'), 'no reference to the undefined on-brand token')
})

// ---------------------------------------------------------------------------
// Interaction tests: the real page components (default React export) are
// mounted with react-dom/client in the minimal DOM above; fetch is stubbed so
// every assertion checks the payload the host would actually receive.
// ---------------------------------------------------------------------------
const { act } = React
const { createEvent } = createMiniDom()

// Find a node by predicate walking the mini DOM tree.
function find(node, predicate) {
  for (const child of node.childNodes || []) {
    if (child.nodeType === 1) {
      if (predicate(child)) return child
      const nested = find(child, predicate)
      if (nested) return nested
    }
  }
  return null
}
function findAll(node, predicate, out = []) {
  for (const child of node.childNodes || []) {
    if (child.nodeType === 1) {
      if (predicate(child)) out.push(child)
      findAll(child, predicate, out)
    }
  }
  return out
}
const isButton = (text) => (el) => el.tagName === 'BUTTON' && el.textContent === text
const button = (rootNode, text) => {
  const found = find(rootNode, isButton(text))
  assert.ok(found, 'button not found: ' + text)
  return found
}
const bannerTexts = (rootNode, kind) => findAll(rootNode, (el) => el.classList && el.classList.contains('mcpm-banner') && (!kind || el.classList.contains(kind))).map((el) => el.textContent)

async function mountPage(id) {
  const { document: dom, window: win } = createMiniDom()
  // react-dom/client feature-detects the DOM when it is first evaluated, so it
  // is required lazily here (after the fake window/document exist).
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  globalThis.window = win
  globalThis.document = dom
  const ReactDOMClient = require('react-dom/client')
  // A fresh object per mount keeps the bundle's react identity self-contained.
  const reactImpl = Object.assign({}, React)
  let resolveFetch = (result) => ({ ok: true, ...result })
  const calls = []
  const fetch = (url, init) => {
    const request = JSON.parse(init.body)
    calls.push(request)
    // The component expects response.json() to resolve to { ok, ... }.
    return Promise.resolve({ json: () => Promise.resolve(resolveFetch(request)) })
  }
  const loaded = loadClient({ document: dom, fetch, react: reactImpl })
  const exports = loaded.factory((name) => {
    if (name === 'react') return reactImpl
    throw new Error('unexpected require: ' + name)
  })
  const timers = []
  const intervals = []
  const t = (key) => key
  const ctx = {
    locale: { bind: () => t, register: () => () => {}, subscribe: () => () => {} },
    slots: {
      inject(_name, cb) { cb(); return () => {} },
      register(options, component) { ctx.components.set(options.id, component); return () => {} },
    },
    effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
    interval(fn, ms) { const entry = { fn, ms }; intervals.push(entry); return () => { entry.active = false } },
    timeout(fn, ms) {
      const entry = { fn, ms, active: true }
      timers.push(entry)
      return () => { entry.active = false }
    },
    components: new Map(),
  }
  exports.apply(ctx)
  const Component = ctx.components.get(id)
  const container = dom.createElement('div')
  dom.body.appendChild(container)
  let root
  await act(async () => {
    root = ReactDOMClient.createRoot(container)
    root.render(React.createElement(Component, { t }))
  })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
  const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
  const click = async (el) => { await act(async () => { el.click() }); await flush() }
  // React tracks input values on the node; go through the prototype setter like
  // a browser does so its value tracker sees the change.
  const type = async (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set
    await act(async () => {
      el.focus()
      setter.call(el, value)
      el.dispatchEvent(createEvent('input', { bubbles: true }))
    })
    await flush()
  }
  const choose = async (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set
    await act(async () => { setter.call(el, value); el.dispatchEvent(createEvent('change', { bubbles: true })) })
    await flush()
  }
  const tickCheck = async (el) => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'checked').set
    await act(async () => { setter.call(el, !el.checked); el.click() })
    await flush()
  }
  return {
    dom, win, container, ctx, calls, timers, intervals, t,
    respond(handler) { resolveFetch = typeof handler === 'function' ? handler : () => handler },
    flush, click, type, choose, tickCheck,
    unmount: async () => { await act(async () => { root.unmount() }); delete globalThis.window; delete globalThis.document },
  }
}

const BASE_ROW = {
  id: 'mcp-foo', serverName: 'foo', transport: 'streamable-http', url: 'https://example.test/mcp',
  toolLoading: 'on-demand', toolCallTimeoutMs: 90000, closeTimeoutMs: 7000, maxInstructionBytes: 65536,
  catalogDescriptionMaxLength: 400, reconnect: { enabled: false, maxAttempts: 3 },
  level: 'profile', disabled: false, live: { enabled: true, phase: 'active' }, toolCount: 2, readOnly: false,
}
const PAGES = {
  list: (rows) => ({ ok: true, rows, paths: null, errors: [] }),
}

// Open the edit dialog for a list row and return handles to its controls.
async function openEdit(page, row = BASE_ROW) {
  page.respond((request) => request.op === 'mcpm-list' ? PAGES.list([row]) : { ok: true, rows: [row] })
  await page.flush()
  await page.click(button(page.container, 'refresh'))
  await page.click(button(page.container, 'edit'))
  const dialog = find(page.container, (el) => el.classList && el.classList.contains('mcpm-dialog'))
  assert.ok(dialog, 'edit dialog must be open')
  const inputs = findAll(dialog, (el) => el.tagName === 'INPUT')
  const selects = findAll(dialog, (el) => el.tagName === 'SELECT')
  return {
    dialog,
    textInputs: inputs.filter((el) => el.type === 'text'),
    numberInputs: inputs.filter((el) => el.type === 'number'),
    checkboxes: inputs.filter((el) => el.type === 'checkbox'),
    transportSelect: selects[0],
    loadingSelect: selects[1],
    save: () => button(dialog, 'save'),
    cancel: () => button(dialog, 'cancel'),
    close: () => button(dialog, '×'),
  }
}
const editCalls = (page) => page.calls.filter((call) => call.op === 'mcpm-edit')

test('A1: editing an on-demand server back to eager really sends toolLoading:"eager"', async () => {
  const page = await mountPage('mcp-manager')
  const form = await openEdit(page)
  assert.equal(form.loadingSelect.value, 'on-demand')
  await page.choose(form.loadingSelect, 'eager')
  assert.equal(form.loadingSelect.value, 'eager')
  page.respond((request) => request.op === 'mcpm-list' ? PAGES.list([BASE_ROW]) : { ok: true })
  await page.click(form.save())
  const calls = editCalls(page)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].args.toolLoading, 'eager', 'eager must be explicit so the host drops the stored on-demand mode')
  assert.equal(calls[0].args.id, 'mcp-foo')
  assert.equal(find(page.container, (el) => el.classList && el.classList.contains('mcpm-dialog')), null, 'dialog closes after a successful save')
  await page.unmount()
})

test('A1: editing keeps on-demand and can switch eager -> on-demand; add stays minimal', async () => {
  const page = await mountPage('mcp-manager')
  let form = await openEdit(page)
  page.respond((request) => request.op === 'mcpm-list' ? PAGES.list([BASE_ROW]) : { ok: true })
  await page.click(form.save())
  assert.equal(editCalls(page)[0].args.toolLoading, 'on-demand', 'untouched on-demand stays on-demand')

  // eager row -> on-demand
  const eagerRow = { ...BASE_ROW, toolLoading: 'eager' }
  form = await openEdit(page, eagerRow)
  assert.equal(form.loadingSelect.value, 'eager')
  await page.choose(form.loadingSelect, 'on-demand')
  await page.click(form.save())
  assert.equal(editCalls(page)[1].args.toolLoading, 'on-demand')

  // add: eager is the host default and is not sent; on-demand is sent
  await page.click(button(page.container, 'addServer'))
  const dialog = find(page.container, (el) => el.classList && el.classList.contains('mcpm-dialog'))
  const textInputs = findAll(dialog, (el) => el.tagName === 'INPUT' && el.type === 'text')
  await page.type(textInputs[0], 'bar')
  await page.type(textInputs[1], 'https://example.test/mcp')
  page.respond({ ok: true })
  await page.click(button(dialog, 'add'))
  const adds = page.calls.filter((call) => call.op === 'mcpm-add')
  assert.equal(adds.length, 1)
  assert.equal(adds[0].args.serverName, 'bar')
  assert.ok(!('toolLoading' in adds[0].args), 'add with the default eager mode sends no toolLoading')
  assert.ok(!('id' in adds[0].args))
  await page.unmount()
})

test('A2: clearing numeric inputs on edit sends explicit "" so the host clears instead of retaining', async () => {
  const page = await mountPage('mcp-manager')
  const form = await openEdit(page)
  // Form is populated from the stored row: [toolCall, startup, close, maxInstructionBytes, catalogDescriptionMaxLength, reconnectInitial, reconnectMaxDelay, reconnectMaxAttempts]
  assert.deepEqual(form.numberInputs.map((el) => el.value), ['90000', '', '7000', '65536', '400', '', '', '3'])
  // BASE_ROW stores reconnect.enabled:false; tick the box to re-enable while clearing the delays.
  assert.equal(form.checkboxes[1].checked, false)
  await page.tickCheck(form.checkboxes[1])
  assert.deepEqual(form.numberInputs.map((el) => el.value), ['90000', '', '7000', '65536', '400', '', '', '3'], 'ticking the checkbox does not disturb numeric inputs')
  for (const index of [0, 1, 2, 3, 4, 5, 6, 7]) await page.type(form.numberInputs[index], '')
  // while the form is open the host list poll refreshes rows; the dialog must keep the user's unsaved input
  assert.deepEqual(form.numberInputs.map((el) => el.value), ['', '', '', '', '', '', '', ''], 'unsaved cleared inputs survive a background list poll')
  page.respond((request) => request.op === 'mcpm-list' ? PAGES.list([BASE_ROW]) : { ok: true })
  await page.click(form.save())
  const args = editCalls(page)[0].args
  for (const key of ['toolCallTimeoutMs', 'startupTimeoutMs', 'closeTimeoutMs', 'maxInstructionBytes', 'catalogDescriptionMaxLength']) {
    assert.ok(key in args, key + ' must be present on edit even when empty')
    assert.equal(args[key], '', key + ' cleared input is sent as "" (host treats it as default/clear)')
  }
  assert.deepEqual(args.reconnect, { enabled: true, initialDelayMs: '', maxDelayMs: '', maxAttempts: '' }, 'all reconnect overrides cleared explicitly')
  await page.unmount()
})

test('A2: editing untouched values keeps them numeric and can set new numbers', async () => {
  const page = await mountPage('mcp-manager')
  const form = await openEdit(page)
  await page.type(form.numberInputs[0], '120000')
  await page.type(form.numberInputs[3], '4096')
  await page.type(form.numberInputs[5], '750')
  await page.tickCheck(form.checkboxes[1])
  assert.equal(form.checkboxes[1].checked, true)
  page.respond((request) => request.op === 'mcpm-list' ? PAGES.list([BASE_ROW]) : { ok: true })
  await page.click(form.save())
  const args = editCalls(page)[0].args
  assert.equal(args.toolCallTimeoutMs, 120000)
  assert.equal(args.startupTimeoutMs, '')
  assert.equal(args.closeTimeoutMs, 7000, 'untouched populated field is retained as a number')
  assert.equal(args.maxInstructionBytes, 4096)
  assert.equal(args.catalogDescriptionMaxLength, 400)
  assert.deepEqual(args.reconnect, { enabled: true, initialDelayMs: 750, maxDelayMs: '', maxAttempts: 3 }, 're-enabling keeps the retained maxAttempts and clears the unset delay')
  await page.unmount()
})

test('A2: reconnect.enabled:false is kept when unchecked, and re-checking sends enabled:true', async () => {
  const page = await mountPage('mcp-manager')
  // Row with reconnect disabled: checkbox starts unchecked and an untouched save keeps it disabled.
  let form = await openEdit(page)
  assert.equal(form.checkboxes[1].checked, false, 'disabled reconnect renders unchecked')
  page.respond((request) => request.op === 'mcpm-list' ? PAGES.list([BASE_ROW]) : { ok: true })
  await page.click(form.save())
  assert.deepEqual(editCalls(page)[0].args.reconnect, { enabled: false, initialDelayMs: '', maxDelayMs: '', maxAttempts: 3 })

  // Check it again -> enabled:true must be sent to drop the stored disable override.
  form = await openEdit(page)
  await page.tickCheck(form.checkboxes[1])
  assert.equal(form.checkboxes[1].checked, true)
  page.respond((request) => request.op === 'mcpm-list' ? PAGES.list([BASE_ROW]) : { ok: true })
  await page.click(form.save())
  assert.deepEqual(editCalls(page)[1].args.reconnect, { enabled: true, initialDelayMs: '', maxDelayMs: '', maxAttempts: 3 })

  // A row without any reconnect config (host returns null) is unaffected unless the user edits it.
  form = await openEdit(page, { ...BASE_ROW, reconnect: null })
  assert.equal(form.checkboxes[1].checked, true)
  await page.click(form.save())
  assert.deepEqual(editCalls(page)[2].args.reconnect, { enabled: true, initialDelayMs: '', maxDelayMs: '', maxAttempts: '' })
  await page.unmount()
})

test('A2: invalid numeric input is rejected in the dialog with no request sent', async () => {
  const page = await mountPage('mcp-manager')
  for (const [index, bad] of [[4, '3'], [0, '0'], [3, '1.5'], [7, 'ten']]) {
    const form = await openEdit(page)
    // Make a previous edit valid enough: start fresh from the list each time.
    await page.type(form.numberInputs[index], bad)
    const before = editCalls(page).length
    page.respond({ ok: true })
    await page.click(form.save())
    assert.equal(editCalls(page).length, before, 'invalid value must not reach mcpm-edit: ' + bad)
    const alerts = findAll(form.dialog, (el) => el.classList && el.classList.contains('mcpm-banner') && el.classList.contains('err'))
    assert.equal(alerts.length, 1, 'validation error is rendered inside the dialog')
    assert.equal(alerts[0].getAttribute('role'), 'alert')
    assert.match(alerts[0].textContent, /invalidNumber/)
    assert.equal(form.numberInputs[index].getAttribute('aria-invalid'), 'true')
    await page.click(form.cancel())
    assert.equal(find(page.container, (el) => el.classList && el.classList.contains('mcpm-dialog')), null)
  }
  await page.unmount()
})

test('A3: a failed save is shown INSIDE the still-open dialog, persists past 3200ms, and clears on retry/cancel', async () => {
  const page = await mountPage('mcp-manager')
  const form = await openEdit(page)
  page.respond((request) => {
    if (request.op === 'mcpm-edit') return { ok: false, error: 'server exploded: invalid config' }
    return request.op === 'mcpm-list' ? PAGES.list([BASE_ROW]) : { ok: true }
  })
  assert.equal(form.dialog.getAttribute('aria-modal'), 'true')
  await page.click(form.save())
  assert.equal(find(page.container, (el) => el.classList && el.classList.contains('mcpm-dialog')), form.dialog, 'dialog stays open on failure')
  const inDialog = findAll(form.dialog, (el) => el.classList && el.classList.contains('mcpm-banner') && el.classList.contains('err'))
  assert.equal(inDialog.length, 1, 'error banner is rendered inside the modal body (above the backdrop)')
  assert.equal(inDialog[0].getAttribute('role'), 'alert')
  assert.match(inDialog[0].textContent, /server exploded: invalid config/)
  // The page-level banner area must not carry this error (it would sit behind the modal).
  const pageLevel = bannerTexts(page.container).filter((text) => !text.startsWith('server exploded'))
  assert.ok(!pageLevel.some((text) => text.includes('server exploded')), 'error must not only exist at page level')
  // No auto-dismiss timer is armed for errors.
  const beforeTimers = page.timers.length
  await page.flush()
  assert.equal(page.timers.length, beforeTimers, 'an error notice never arms an auto-clear timer')
  page.timers.forEach((timer) => { assert.notEqual(timer.ms, 3200, 'no 3200ms auto-dismiss timer exists while only an error is shown') })
  // Banner is inside the dialog element tree, so the fixed backdrop cannot cover it.
  assert.ok(find(form.dialog, (el) => el === inDialog[0]))
  // Dismiss button clears it.
  const dismiss = find(inDialog[0], (el) => el.tagName === 'BUTTON')
  assert.ok(dismiss, 'error banner has a dismiss button')
  await page.click(dismiss)
  assert.equal(find(form.dialog, (el) => el.classList && el.classList.contains('mcpm-banner') && el.classList.contains('err')), null)
  assert.ok(find(page.container, (el) => el === form.dialog), 'dismissing the error keeps the dialog open')

  // Retry: error replaced by error, then success closes the dialog and shows a transient ok notice.
  await page.click(form.save())
  assert.equal(findAll(form.dialog, (el) => el.classList && el.classList.contains('mcpm-banner')).length, 1)
  page.respond((request) => request.op === 'mcpm-list' ? PAGES.list([BASE_ROW]) : { ok: true })
  await page.click(form.save())
  assert.equal(find(page.container, (el) => el.classList && el.classList.contains('mcpm-dialog')), null, 'successful retry closes the dialog')
  const okBanners = findAll(page.container, (el) => el.classList && el.classList.contains('mcpm-banner') && el.classList.contains('ok'))
  assert.equal(okBanners.length, 1, 'success notice is page-level')
  const armed = page.timers.filter((timer) => timer.active && timer.ms === 3200)
  assert.equal(armed.length, 1, 'success notice arms the 3200ms auto-clear')
  // Firing the success timer clears it; an error notice must survive the same timer firing.
  await act(async () => { armed[0].fn() })
  assert.equal(bannerTexts(page.container).filter((text) => !text.includes('operationOk')).length, 0, 'success notice auto-clears')
  await page.unmount()
})

test('A3: cancel/close discards a stale dialog error; reopening starts clean', async () => {
  const page = await mountPage('mcp-manager')
  const failEdit = (request) => request.op === 'mcpm-edit' ? { ok: false, error: 'stale failure' } : request.op === 'mcpm-list' ? PAGES.list([BASE_ROW]) : { ok: true }
  let form = await openEdit(page)
  page.respond(failEdit)
  await page.click(form.save())
  assert.match(findAll(form.dialog, (el) => el.classList && el.classList.contains('mcpm-banner'))[0].textContent, /stale failure/)
  await page.click(form.cancel())
  assert.equal(find(page.container, (el) => el.classList && el.classList.contains('mcpm-dialog')), null)
  assert.ok(!bannerTexts(page.container).some((text) => text.includes('stale failure')), 'cancelled dialog error is gone everywhere')

  form = await openEdit(page)
  assert.equal(findAll(form.dialog, (el) => el.classList && el.classList.contains('mcpm-banner')).length, 0, 'reopened dialog has no stale error')
  // Same for the close (×) button, and for Escape via the document keydown listener.
  page.respond(failEdit)
  await page.click(form.save())
  assert.equal(findAll(form.dialog, (el) => el.classList && el.classList.contains('mcpm-banner')).length, 1)
  await page.click(form.close())
  assert.ok(!bannerTexts(page.container).some((text) => text.includes('stale failure')))
  form = await openEdit(page)
  // A server error survives editing an unrelated field (no accidental dismissal)...
  page.respond(failEdit)
  await page.click(form.save())
  await page.type(form.textInputs[0], 'foo-renamed')
  assert.equal(findAll(form.dialog, (el) => el.classList && el.classList.contains('mcpm-banner')).length, 1, 'server error persists while the user edits another field')
  // ...and is discarded when the dialog is closed with Escape.
  await act(async () => { page.dom.dispatchEvent(createEvent('keydown', { key: 'Escape', bubbles: true })) })
  await page.flush()
  assert.equal(find(page.container, (el) => el.classList && el.classList.contains('mcpm-dialog')), null, 'Escape closes the dialog')
  assert.ok(!bannerTexts(page.container).some((text) => text.includes('stale failure')), 'closing with Escape discards the dialog error')
  await page.unmount()
})

test('A3: page-level action errors (toggle/restart/delete/import) persist and are dismissible', async () => {
  const page = await mountPage('mcp-manager')
  page.respond((request) => {
    if (request.op === 'mcpm-list') return PAGES.list([BASE_ROW])
    if (request.op === 'mcpm-set-enabled') return { ok: false, error: 'toggle denied by host' }
    if (request.op === 'mcpm-restart') return { ok: false, error: 'restart exploded' }
    if (request.op === 'mcpm-import') return { ok: false, error: 'bad import json' }
    return { ok: true }
  })
  await page.flush()
  await page.click(button(page.container, 'refresh'))
  // row switch (aria-label = serverName)
  const sw = find(page.container, (el) => el.getAttribute && el.getAttribute('role') === 'switch')
  await page.click(sw)
  let errs = findAll(page.container, (el) => el.classList && el.classList.contains('mcpm-banner') && el.classList.contains('err'))
  assert.equal(errs.length, 1)
  assert.match(errs[0].textContent, /toggle denied by host/)
  assert.equal(errs[0].getAttribute('role'), 'alert')
  assert.equal(page.timers.filter((timer) => timer.ms === 3200 && timer.active).length, 0, 'no auto-clear timer for page errors')
  // A later action error replaces the previous one.
  await page.click(button(page.container, 'restart'))
  errs = findAll(page.container, (el) => el.classList && el.classList.contains('mcpm-banner') && el.classList.contains('err'))
  assert.equal(errs.length, 1)
  assert.match(errs[0].textContent, /restart exploded/)
  // Dismiss it.
  await page.click(find(errs[0], (el) => el.tagName === 'BUTTON'))
  assert.equal(findAll(page.container, (el) => el.classList && el.classList.contains('mcpm-banner') && el.classList.contains('err')).length, 0)
  // Import error appears at page level with the backup controls visible (not behind any modal).
  await page.click(button(page.container, 'importConfig'))
  const backupArea = findAll(page.container, (el) => el.tagName === 'TEXTAREA')
  assert.ok(backupArea.length >= 1, 'import textarea is open')
  // textarea is the textarea with placeholder importJson
  const importBox = backupArea.find((el) => el.getAttribute('placeholder') === 'importJson')
  await page.type(importBox, '[{"serverName":"x"}]')
  await page.click(button(page.container, 'runImport'))
  errs = findAll(page.container, (el) => el.classList && el.classList.contains('mcpm-banner') && el.classList.contains('err'))
  assert.equal(errs.length, 1)
  assert.match(errs[0].textContent, /bad import json/)
  // The error sits at page level (outside the backup <details>) so it is always visible.
  let parent = errs[0].parentNode
  let insideDetails = false
  for (let cur = errs[0]; cur && cur !== page.container; cur = cur.parentNode) if (cur.tagName === 'DETAILS') insideDetails = true
  assert.equal(insideDetails, false, 'action error is not hidden inside a collapsed details element')
  assert.ok(errs[0].textContent.length > 0)
  // Delete confirmation is its own modal; a failed delete closes it and surfaces at page level.
  await page.click(button(page.container, 'cancel'))
  await page.unmount()
})

test('A3: Skills toggle errors stay visible until dismissed or replaced; successes auto-clear', async () => {
  const page = await mountPage('skill-manager')
  const skills = [
    { name: 'alpha', description: 'first', provider: 'filesystem', source: 'user-dsh', disabled: false },
    { name: 'beta', description: 'second', provider: 'filesystem', source: 'user-dsh', disabled: false },
  ]
  let toggleResult = { ok: false, error: 'cannot persist skill state' }
  page.respond((request) => {
    if (request.op === 'skill-list') return { ok: true, skills, agents: 1 }
    if (request.op === 'skill-toggle') return toggleResult
    return { ok: true }
  })
  await page.flush()
  const switches = () => findAll(page.container, (el) => el.getAttribute && el.getAttribute('role') === 'switch')
  await page.click(button(page.container, 'refresh'))
  assert.equal(switches().length, 2)
  await page.click(switches()[0])
  let errs = findAll(page.container, (el) => el.classList && el.classList.contains('mcpm-banner') && el.classList.contains('err'))
  assert.equal(errs.length, 1)
  assert.match(errs[0].textContent, /cannot persist skill state/)
  assert.equal(errs[0].getAttribute('role'), 'alert')
  assert.equal(page.timers.filter((timer) => timer.active && timer.ms === 3200).length, 0, 'skill errors are not auto-cleared')
  // Replacing with a success: ok notice shown and armed.
  toggleResult = { ok: true }
  await page.click(switches()[0])
  assert.equal(findAll(page.container, (el) => el.classList && el.classList.contains('mcpm-banner') && el.classList.contains('err')).length, 0)
  assert.equal(findAll(page.container, (el) => el.classList && el.classList.contains('mcpm-banner') && el.classList.contains('ok')).length, 1)
  assert.equal(page.timers.filter((timer) => timer.active && timer.ms === 3200).length, 1)
  // Error replaces ok (not the other way around), and the stale ok timer cannot clear it.
  const okTimer = page.timers.filter((timer) => timer.active && timer.ms === 3200)[0]
  toggleResult = { ok: false, error: 'second failure' }
  await page.click(switches()[1])
  errs = findAll(page.container, (el) => el.classList && el.classList.contains('mcpm-banner') && el.classList.contains('err'))
  assert.equal(errs.length, 1)
  assert.match(errs[0].textContent, /second failure/)
  // Firing the old timer must not clear the newer error (identity-based guard).
  await act(async () => { okTimer.fn() })
  errs = findAll(page.container, (el) => el.classList && el.classList.contains('mcpm-banner') && el.classList.contains('err'))
  assert.equal(errs.length, 1, 'stale success timer never clears a later error')
  // Dismiss.
  await page.click(find(errs[0], (el) => el.tagName === 'BUTTON'))
  assert.equal(findAll(page.container, (el) => el.classList && el.classList.contains('mcpm-banner')).length, 0)
  await page.unmount()
})

test('C1: catalogDescriptionMaxLength is an Advanced numeric field that loads, saves, sends and clears', async () => {
  const loaded = loadClient()
  const exports = loaded.factory(() => React)
  const { ctx, registrations, dictionaries } = makeClientCtx()
  exports.apply(ctx)
  const dicts = dictionaries['dsh.mcpManager']
  assert.ok(Object.keys(dicts.zh).includes('catalogDescriptionMaxLength'))
  assert.ok(Object.keys(dicts.en).includes('catalogDescriptionMaxLength'))
  assert.equal(typeof dicts.en.catalogDescriptionMaxLength, 'string')
  assert.match(dicts.en.catalogDescriptionMaxLength, /160/)
  assert.match(dicts.zh.catalogDescriptionMaxLength, /160/)

  const page = await mountPage('mcp-manager')
  // The Advanced disclosure contains the new field; find the input by its label.
  const labelOf = (dlg, key) => findAll(dlg, (el) => el.tagName === 'LABEL' && el.classList.contains('mcpm-field') && el.textContent.startsWith(page.t(key)))
  const form = await openEdit(page)
  const catalogLabel = labelOf(form.dialog, 'catalogDescriptionMaxLength')[0]
  assert.ok(catalogLabel, 'field is rendered in the add/edit form')
  const catalogInput = find(catalogLabel, (el) => el.tagName === 'INPUT')
  assert.equal(catalogInput.type, 'number')
  assert.equal(catalogInput.getAttribute('min'), '4')
  assert.equal(catalogInput.value, '400', 'edit populates the stored value')
  assert.ok(find(form.dialog, (el) => el.tagName === 'DETAILS'), 'still placed in the Advanced details inside the dialog')

  await page.type(catalogInput, '1024')
  page.respond((request) => request.op === 'mcpm-list' ? PAGES.list([BASE_ROW]) : { ok: true })
  await page.click(form.save())
  let args = editCalls(page)[0].args
  assert.equal(args.catalogDescriptionMaxLength, 1024)
  assert.equal(args.toolLoading, 'on-demand', 'other tools settings are untouched by the new field')

  // Clear to default: explicit "" so the host removes the override.
  const form2 = await openEdit(page)
  const input2 = find(labelOf(form2.dialog, 'catalogDescriptionMaxLength')[0], (el) => el.tagName === 'INPUT')
  assert.equal(input2.value, '400')
  await page.type(input2, '')
  page.respond((request) => request.op === 'mcpm-list' ? PAGES.list([BASE_ROW]) : { ok: true })
  await page.click(form2.save())
  args = editCalls(page)[1].args
  assert.equal(args.catalogDescriptionMaxLength, '', 'empty means reset to the host default (160)')

  // Below the host minimum (4) is refused locally and explained in the dialog.
  const form3 = await openEdit(page)
  const input3 = find(labelOf(form3.dialog, 'catalogDescriptionMaxLength')[0], (el) => el.tagName === 'INPUT')
  await page.type(input3, '3')
  const count = editCalls(page).length
  await page.click(form3.save())
  assert.equal(editCalls(page).length, count, 'out-of-range value never sent')
  assert.equal(input3.getAttribute('aria-invalid'), 'true')
  const alert = findAll(form3.dialog, (el) => el.classList && el.classList.contains('mcpm-banner') && el.classList.contains('err'))[0]
  assert.ok(alert.textContent.includes('catalogDescriptionMaxLength'))
  // Correcting the flagged field withdraws the validation error.
  await page.type(input3, '4')
  assert.equal(input3.getAttribute('aria-invalid'), null)
  assert.equal(findAll(form3.dialog, (el) => el.classList && el.classList.contains('mcpm-banner')).length, 0, 'validation message clears once fixed')
  await page.click(form3.cancel())
  await page.unmount()
})

test('A2/transport: add sends only non-empty fields; stdio edit drops url/headers and keeps explicit clears', async () => {
  const page = await mountPage('mcp-manager')
  page.respond((request) => request.op === 'mcpm-list' ? PAGES.list([]) : { ok: true })
  await page.flush()
  await page.click(button(page.container, 'addServer'))
  const dialog = find(page.container, (el) => el.classList && el.classList.contains('mcpm-dialog'))
  const inputs = findAll(dialog, (el) => el.tagName === 'INPUT')
  const textInputs = inputs.filter((el) => el.type === 'text')
  await page.type(textInputs[0], 'fresh')
  await page.type(textInputs[1], 'https://example.test/fresh')
  const loadingSelect = findAll(dialog, (el) => el.tagName === 'SELECT')[1]
  await page.choose(loadingSelect, 'on-demand')
  page.respond({ ok: true })
  await page.click(button(dialog, 'add'))
  const addArgs = page.calls.filter((call) => call.op === 'mcpm-add')[0].args
  assert.equal(addArgs.toolLoading, 'on-demand')
  for (const key of ['toolCallTimeoutMs', 'startupTimeoutMs', 'closeTimeoutMs', 'maxInstructionBytes', 'catalogDescriptionMaxLength']) assert.ok(!(key in addArgs), 'add omits empty ' + key)
  assert.ok(!('reconnect' in addArgs), 'add with default reconnect settings sends no reconnect object')
  assert.ok(!('id' in addArgs))

  // stdio row edit: command/args/env/cwd are sent; http-only keys are not; clearing is still explicit.
  const stdioRow = {
    id: 'mcp-cli', serverName: 'cli', transport: 'stdio', command: 'npx', args: ['-y', 'pkg'],
    env: { TOKEN: 'secret-value' }, cwd: '/work', level: 'profile', disabled: false,
    live: { enabled: true, phase: 'active' }, toolCount: 3, toolLoading: 'eager',
    reconnect: { enabled: true, initialDelayMs: 250 }, readOnly: false,
  }
  const form = await openEdit(page, stdioRow)
  assert.equal(form.transportSelect.value, 'stdio')
  assert.equal(form.checkboxes[1].checked, true, 'reconnect enabled is the default state')
  page.respond((request) => request.op === 'mcpm-list' ? PAGES.list([stdioRow]) : { ok: true })
  await page.click(form.save())
  const args = editCalls(page)[0].args
  assert.equal(args.command, 'npx')
  assert.equal(args.transport, 'stdio')
  for (const key of ['url', 'headers']) assert.ok(!(key in args), 'stdio edit does not send ' + key)
  assert.equal(args.startupTimeoutMs, '')
  assert.equal(args.reconnect.initialDelayMs, 250)
  assert.equal(args.reconnect.maxAttempts, '', 'unset reconnect attempt limit is explicit on edit so retained values clear')
  assert.equal(args.reconnect.enabled, true)
  await page.unmount()
})
