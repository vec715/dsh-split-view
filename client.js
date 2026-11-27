/**
 * Split view for the DSH Conversation column.
 *
 * Single pane: the shipped Conversation renders untouched.
 * Two to four panes: this module shadows the `main` slot's `conversation`
 * cell and renders one embedded Conversation per pane, each bound to its own
 * Session through the host's `SessionProvider` (the same path the right
 * Sidebar uses for subagent chats).
 *
 * Panes open by dragging a sidebar Session row onto an edge (left, right,
 * top, bottom) of the Conversation column or of an existing pane, or from the
 * Session row context menu.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-split-view',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useSyncExternalStore } = React

    const NS = 'split-view'
    const MAX_PANES = 4
    const STORAGE_KEY = 'dsh-split-view:layout:v1'
    const RETAIN_SOURCE = 'splitView'
    const PANE_SLOT = 'splitview.pane'

    const DICTS = {
      en: {
        'pane.untitled': 'New chat',
        'pane.close': 'Close pane',
        'pane.maximize': 'Show only this chat',
        'pane.more': 'More',
        'pane.loading': 'Loading…',
        'drop.left': 'Open on the left',
        'drop.right': 'Open on the right',
        'drop.top': 'Open on top',
        'drop.bottom': 'Open below',
        'drop.center': 'Open here',
        'drop.replace': 'Replace this chat',
        'menu.right': 'Open in split right',
        'menu.down': 'Open in split below',
      },
      ru: {
        'pane.untitled': 'Новый чат',
        'pane.close': 'Закрыть панель',
        'pane.maximize': 'Показать только этот чат',
        'pane.more': 'Ещё',
        'pane.loading': 'Загрузка…',
        'drop.left': 'Открыть слева',
        'drop.right': 'Открыть справа',
        'drop.top': 'Открыть сверху',
        'drop.bottom': 'Открыть снизу',
        'drop.center': 'Открыть здесь',
        'drop.replace': 'Заменить этот чат',
        'menu.right': 'Открыть справа в разделённом виде',
        'menu.down': 'Открыть снизу в разделённом виде',
      },
      zh: {
        'pane.untitled': '新对话',
        'pane.close': '关闭窗格',
        'pane.maximize': '仅显示此对话',
        'pane.more': '更多',
        'pane.loading': '加载中…',
        'drop.left': '在左侧打开',
        'drop.right': '在右侧打开',
        'drop.top': '在上方打开',
        'drop.bottom': '在下方打开',
        'drop.center': '在此打开',
        'drop.replace': '替换此对话',
        'menu.right': '在右侧分屏打开',
        'menu.down': '在下方分屏打开',
      },
    }

    // ---------------------------------------------------------------- store

    function createStore(initial) {
      let value = initial
      const listeners = new Set()
      return {
        getSnapshot: () => value,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        set(next) {
          if (next === value) return
          value = next
          for (const listener of [...listeners]) listener()
        },
      }
    }

    function useStore(store) {
      return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
    }

    // ----------------------------------------------------------- layout tree
    // leaf:  { t: 'leaf', id, sessionId }
    // split: { t: 'split', id, dir: 'row' | 'col', ratio, a, b }

    let seq = 0
    const nid = () => `n${Date.now().toString(36)}${(seq++).toString(36)}`
    const makeLeaf = sessionId => ({ t: 'leaf', id: nid(), sessionId })

    function leavesOf(node, out = []) {
      if (!node) return out
      if (node.t === 'leaf') out.push(node)
      else { leavesOf(node.a, out); leavesOf(node.b, out) }
      return out
    }

    /** Replace the node `id` with `next` (null removes it and collapses its parent). */
    function replaceNode(node, id, next) {
      if (!node) return node
      if (node.id === id) return next
      if (node.t !== 'split') return node
      const a = replaceNode(node.a, id, next)
      const b = replaceNode(node.b, id, next)
      if (a === node.a && b === node.b) return node
      if (!a) return b
      if (!b) return a
      return { ...node, a, b }
    }

    function updateSplit(node, id, patch) {
      if (!node || node.t !== 'split') return node
      if (node.id === id) return { ...node, ...patch }
      const a = updateSplit(node.a, id, patch)
      const b = updateSplit(node.b, id, patch)
      return a === node.a && b === node.b ? node : { ...node, a, b }
    }

    function splitAround(target, side, added) {
      const dir = side === 'left' || side === 'right' ? 'row' : 'col'
      const first = side === 'left' || side === 'top'
      return { t: 'split', id: nid(), dir, ratio: 0.5, a: first ? added : target, b: first ? target : added }
    }

    const isSplit = root => root != null && root.t === 'split'

    function validNode(node, depth = 0) {
      if (!node || typeof node !== 'object' || depth > 6) return false
      if (node.t === 'leaf') return typeof node.id === 'string' && typeof node.sessionId === 'string'
      return node.t === 'split' && (node.dir === 'row' || node.dir === 'col')
        && typeof node.ratio === 'number' && validNode(node.a, depth + 1) && validNode(node.b, depth + 1)
    }

    function loadLayout() {
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY)
        if (!raw) return { root: null, focus: null }
        const parsed = JSON.parse(raw)
        if (!validNode(parsed.root) || !isSplit(parsed.root) || leavesOf(parsed.root).length > MAX_PANES) {
          return { root: null, focus: null }
        }
        return { root: parsed.root, focus: typeof parsed.focus === 'string' ? parsed.focus : null }
      } catch (_error) {
        return { root: null, focus: null }
      }
    }

    function computeLayout(node, x, y, w, hgt, panes, dividers) {
      if (node.t === 'leaf') { panes.push({ leaf: node, x, y, w, h: hgt }); return }
      const r = node.ratio
      if (node.dir === 'row') {
        const wa = w * r
        computeLayout(node.a, x, y, wa, hgt, panes, dividers)
        computeLayout(node.b, x + wa, y, w - wa, hgt, panes, dividers)
        dividers.push({ split: node, x: x + wa, y, len: hgt, box: { x, y, w, h: hgt } })
      } else {
        const ha = hgt * r
        computeLayout(node.a, x, y, w, ha, panes, dividers)
        computeLayout(node.b, x, y + ha, w, hgt - ha, panes, dividers)
        dividers.push({ split: node, x, y: y + ha, len: w, box: { x, y, w, h: hgt } })
      }
    }

    // ----------------------------------------------------------------- icons

    const svg = (size, children) => h('svg', {
      width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
      stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round',
      'aria-hidden': true, style: { display: 'block', flex: 'none' },
    }, ...children)

    const IconClose = ({ size = 14 }) => svg(size, [h('path', { key: 1, d: 'M4 4l8 8M12 4l-8 8' })])
    const IconMaximize = ({ size = 14 }) => svg(size, [h('rect', { key: 1, x: 2.5, y: 2.5, width: 11, height: 11, rx: 2 })])
    const IconSplitRight = ({ size = 16 }) => svg(size, [
      h('rect', { key: 1, x: 2, y: 3, width: 12, height: 10, rx: 2 }),
      h('path', { key: 2, d: 'M8 3v10' }),
    ])
    const IconSplitDown = ({ size = 16 }) => svg(size, [
      h('rect', { key: 1, x: 2, y: 3, width: 12, height: 10, rx: 2 }),
      h('path', { key: 2, d: 'M2 8h12' }),
    ])

    // ------------------------------------------------------------------- css

    const CSS = `
.dshsv-host{position:relative;width:100%;height:100%;min-width:0;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-base)}
.dshsv-pane{position:absolute;display:flex;flex-direction:column;min-width:0;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-base)}
.dshsv-pane[data-focused]::before{content:"";position:absolute;left:0;right:0;top:0;height:2px;background:var(--dsw-alias-brand-primary);z-index:20;pointer-events:none}
.dshsv-head{position:relative;flex:none;display:flex;align-items:center;gap:2px;height:44px;box-sizing:border-box;padding:0 10px 0 20px;border-bottom:0.5px solid var(--dsw-alias-border-l3,var(--dsw-alias-border-l1))}
.dshsv-pane[data-leading] .dshsv-head{padding-inline-start:max(20px,var(--dsh-frame-leading-clearance,0px))}
.dshsv-title{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;line-height:20px;font-weight:500;color:var(--dsw-alias-label-primary);padding-right:4px}
.dshsv-pane:not([data-focused]) .dshsv-title{color:var(--dsw-alias-label-secondary)}
.dshsv-menu{flex:none;display:inline-flex;align-items:center;-webkit-app-region:no-drag}
.dshsv-spacer{flex:1;min-width:8px}
.dshsv-btn{flex:none;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:none;border-radius:var(--dsw-radius-md,6px);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;-webkit-app-region:no-drag}
.dshsv-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
@media (hover:hover){.dshsv-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12));color:var(--dsw-alias-label-primary)}}
.dshsv-body{position:relative;flex:1;min-height:0;min-width:0;display:flex;flex-direction:column}
.dshsv-loading{margin:auto;font-size:13px;color:var(--dsw-alias-label-secondary)}
.dshsv-divider{position:absolute;z-index:15;touch-action:none;-webkit-app-region:no-drag}
.dshsv-divider[data-dir=row]{width:9px;transform:translateX(-50%);cursor:col-resize}
.dshsv-divider[data-dir=col]{height:9px;transform:translateY(-50%);cursor:row-resize}
.dshsv-divider::after{content:"";position:absolute;background:var(--dsw-alias-border-l2);transition:background .12s ease}
.dshsv-divider[data-dir=row]::after{left:4px;top:0;bottom:0;width:1px}
.dshsv-divider[data-dir=col]::after{top:4px;left:0;right:0;height:1px}
.dshsv-divider:hover::after,.dshsv-divider[data-active]::after{background:var(--dsw-alias-brand-primary)}
.dshsv-drop{position:absolute;inset:0;z-index:30;-webkit-app-region:no-drag}
.dshsv-preview{position:absolute;box-sizing:border-box;display:flex;align-items:center;justify-content:center;border-radius:10px;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent);border:1.5px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,transparent);transition:left .12s ease,top .12s ease,width .12s ease,height .12s ease;pointer-events:none}
.dshsv-chip{padding:6px 10px;border-radius:8px;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);font-size:13px;line-height:18px;box-shadow:0 2px 12px rgba(0,0,0,.14);white-space:nowrap}
.dshsv-dock{position:fixed;z-index:1000;pointer-events:auto}
`
    const Style = () => h('style', null, CSS)

    // ------------------------------------------------------------ drop zone

    const PREVIEW_RECT = {
      left: { left: '6px', top: '6px', width: 'calc(50% - 9px)', height: 'calc(100% - 12px)' },
      right: { left: 'calc(50% + 3px)', top: '6px', width: 'calc(50% - 9px)', height: 'calc(100% - 12px)' },
      top: { left: '6px', top: '6px', width: 'calc(100% - 12px)', height: 'calc(50% - 9px)' },
      bottom: { left: '6px', top: 'calc(50% + 3px)', width: 'calc(100% - 12px)', height: 'calc(50% - 9px)' },
      center: { left: '6px', top: '6px', width: 'calc(100% - 12px)', height: 'calc(100% - 12px)' },
    }

    return {
      inject: ['slots', 'sessions', 'uiWorkspace', 'locale'],
      apply(ctx) {
        for (const [locale, dict] of Object.entries(DICTS)) {
          ctx.effect(() => ctx.locale.register(NS, locale, dict), `split-view: ${locale} dictionary`)
        }
        const tr = ctx.locale.bind(NS)

        const layout = createStore(loadLayout())
        /** Active sidebar Session drag: `{ sessionId, mainRect }` or null. */
        const drag = createStore(null)

        ctx.effect(() => layout.subscribe(() => {
          try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(layout.getSnapshot())) } catch (_error) { /* quota or privacy mode */ }
        }), 'split-view: persist layout')

        const listState = () => ctx.sessions.list.getSnapshot()
        const currentMain = () => {
          const byId = listState().byId || {}
          for (const id in byId) if ((byId[id].retainedBy?.mainView ?? 0) > 0) return id
          return undefined
        }
        const sessionKnown = id => typeof id === 'string' && listState().byId?.[id] !== undefined
        const openSession = (id) => {
          try { ctx.uiWorkspace.openSession(id) } catch (error) { console.error('split-view: open session failed', error) }
        }

        // ---------------------------------------------------------- actions

        function setLayout(root, focus) {
          if (!isSplit(root)) layout.set({ root: null, focus: null })
          else layout.set({ root, focus })
        }

        function focusLeaf(leafId) {
          const state = layout.getSnapshot()
          const target = leavesOf(state.root).find(l => l.id === leafId)
          if (!target) return
          if (state.focus !== leafId) layout.set({ ...state, focus: leafId })
          if (currentMain() !== target.sessionId) openSession(target.sessionId)
        }

        /** Open `sessionId` beside `targetLeafId` (or beside the focused pane / main chat). */
        function openInSplit(sessionId, side, targetLeafId) {
          if (!sessionKnown(sessionId)) return
          const state = layout.getSnapshot()
          let root = state.root
          let targetId = targetLeafId
          if (!isSplit(root)) {
            const mainId = currentMain()
            if (!mainId || mainId === sessionId) { openSession(sessionId); return }
            const base = makeLeaf(mainId)
            root = base
            targetId = base.id
          }
          const existing = leavesOf(root).find(l => l.sessionId === sessionId)
          if (existing) {
            if (existing.id === targetId) return
            root = replaceNode(root, existing.id, null)
          }
          const all = leavesOf(root)
          const target = all.find(l => l.id === targetId) || all.find(l => l.id === state.focus) || all[0]
          if (all.length >= MAX_PANES) {
            setLayout(replaceNode(root, target.id, { ...target, sessionId }), target.id)
          } else {
            const added = makeLeaf(sessionId)
            setLayout(replaceNode(root, target.id, splitAround(target, side, added)), added.id)
          }
          openSession(sessionId)
        }

        function replaceInPane(leafId, sessionId) {
          if (!sessionKnown(sessionId)) return
          const state = layout.getSnapshot()
          let root = state.root
          const target = leavesOf(root).find(l => l.id === leafId)
          if (!target || target.sessionId === sessionId) return
          const existing = leavesOf(root).find(l => l.sessionId === sessionId)
          if (existing) root = replaceNode(root, existing.id, null)
          root = replaceNode(root, leafId, { ...target, sessionId })
          if (!isSplit(root)) { setLayout(null, null); openSession(sessionId); return }
          setLayout(root, leafId)
          openSession(sessionId)
        }

        function closeLeaf(leafId) {
          const state = layout.getSnapshot()
          const root = replaceNode(state.root, leafId, null)
          const rest = leavesOf(root)
          if (rest.length === 0) { setLayout(null, null); return }
          const nextFocus = rest.find(l => l.id === state.focus) || rest[0]
          setLayout(rest.length > 1 ? root : null, nextFocus.id)
          if (currentMain() !== nextFocus.sessionId) openSession(nextFocus.sessionId)
        }

        function maximizeLeaf(leafId) {
          const target = leavesOf(layout.getSnapshot().root).find(l => l.id === leafId)
          setLayout(null, null)
          if (target && currentMain() !== target.sessionId) openSession(target.sessionId)
        }

        // Follow sidebar navigation: the focused pane shows the main Session.
        let lastMain = currentMain()
        ctx.effect(() => ctx.sessions.list.subscribe(() => {
          let state = layout.getSnapshot()
          const list = listState()
          if (isSplit(state.root) && list.phase === 'ready') {
            let root = state.root
            for (const l of leavesOf(root)) if (list.byId?.[l.sessionId] === undefined) root = replaceNode(root, l.id, null)
            if (root !== state.root) {
              const rest = leavesOf(root)
              setLayout(root, rest.some(l => l.id === state.focus) ? state.focus : rest[0]?.id ?? null)
              state = layout.getSnapshot()
            }
          }
          const mainId = currentMain()
          if (mainId === lastMain) return
          lastMain = mainId
          if (!isSplit(state.root) || mainId === undefined) return
          const all = leavesOf(state.root)
          const hit = all.find(l => l.sessionId === mainId)
          if (hit) { if (state.focus !== hit.id) layout.set({ ...state, focus: hit.id }); return }
          const focused = all.find(l => l.id === state.focus) || all[0]
          layout.set({ root: replaceNode(state.root, focused.id, { ...focused, sessionId: mainId }), focus: focused.id })
        }), 'split-view: follow main Session')

        // Detect sidebar Session-row drags (rows carry `data-row-key="session:<id>"`).
        ctx.effect(() => {
          const onStart = (event) => {
            const row = event.target instanceof Element ? event.target.closest('[data-row-key^="session:"]') : null
            if (!row) return
            const sessionId = row.getAttribute('data-row-key').slice('session:'.length)
            const anchor = document.querySelector('[data-slot="main"]')
            const column = anchor && anchor.parentElement
            const r = column ? column.getBoundingClientRect() : null
            drag.set({ sessionId, mainRect: r && r.width > 0 ? { left: r.left, top: r.top, width: r.width, height: r.height } : null })
          }
          const onEnd = () => { if (drag.getSnapshot() !== null) drag.set(null) }
          document.addEventListener('dragstart', onStart, true)
          document.addEventListener('dragend', onEnd, true)
          return () => {
            document.removeEventListener('dragstart', onStart, true)
            document.removeEventListener('dragend', onEnd, true)
          }
        }, 'split-view: Session drag detection')

        // ------------------------------------------------------ components

        function useSessionReference(sessionId) {
          const [entry, setEntry] = useState(null)
          useEffect(() => {
            let reference
            try {
              reference = ctx.sessions.retain(sessionId, { source: RETAIN_SOURCE })
            } catch (error) {
              console.error('split-view: retain failed', error)
              setEntry(null)
              return undefined
            }
            setEntry({ sessionId, reference })
            // Release after React has dropped the Provider that still holds it.
            return () => { setTimeout(() => { reference.release() }, 0) }
          }, [sessionId])
          return entry !== null && entry.sessionId === sessionId ? entry.reference : null
        }

        function DropZone({ allowEdges, replaceLabel, onDrop }) {
          const ref = useRef(null)
          const [zone, setZone] = useState(null)
          const pick = (event) => {
            const r = ref.current.getBoundingClientRect()
            if (!allowEdges) return 'center'
            const x = (event.clientX - r.left) / r.width
            const y = (event.clientY - r.top) / r.height
            const dist = [['left', x], ['right', 1 - x], ['top', y], ['bottom', 1 - y]].sort((p, q) => p[1] - q[1])[0]
            return dist[1] < 0.28 ? dist[0] : 'center'
          }
          const label = zone === null ? null
            : zone === 'center' ? (replaceLabel ? tr('drop.replace') : tr('drop.center'))
              : tr(`drop.${zone}`)
          return h('div', {
            ref,
            className: 'dshsv-drop',
            onDragOver: (event) => {
              event.preventDefault()
              if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
              const next = pick(event)
              if (next !== zone) setZone(next)
            },
            onDragLeave: (event) => {
              if (!ref.current || !ref.current.contains(event.relatedTarget)) setZone(null)
            },
            onDrop: (event) => {
              event.preventDefault()
              const picked = pick(event)
              const fromData = event.dataTransfer ? event.dataTransfer.getData('text/plain') : ''
              const current = drag.getSnapshot()
              const sessionId = sessionKnown(fromData) ? fromData : current?.sessionId
              setZone(null)
              drag.set(null)
              if (sessionId) onDrop(picked, sessionId)
            },
          }, zone !== null && h('div', { className: 'dshsv-preview', style: PREVIEW_RECT[zone] },
            h('span', { className: 'dshsv-chip' }, label)))
        }

        /** Shared embedded Conversation for one pane (session-scoped slot entry). */
        function ChatOnlyView(props) {
          return props.renderSlot('conversation.session', { view: 'chat' })
        }

        function PaneBody({ sessionId, useSession, useConversation, useSessions, renderFactorySlot }) {
          const session = useSession(value => value)
          const conversation = useConversation(value => value)
          const summaryBlank = useSessions(state => state.byId?.[sessionId]?.blank)
          const active = (conversation?.activeTargets?.size ?? 0) > 0
            || (session && !session.blank && !session.awaitingFirstTurn)
            || session?.running === true
          const shellPhase = active ? 'active' : session?.promptAttempted ? 'engaging' : 'blank'
          const settling = shellPhase === 'blank' && session?.openState === 'loading' && summaryBlank !== true
          const hero = shellPhase === 'blank' && (session?.openState === 'open' || summaryBlank === true)
          const phase = settling ? 'settling' : hero ? 'hero' : 'active'
          return renderFactorySlot('conversation.content', { variant: 'embedded', phase, hero }, {
            slots: { views: ChatOnlyView },
          })
        }

        function Pane({ pane, focused, leading, paneCount, dragging, SessionProvider, renderSlot, renderFactorySlot, useSessions, t }) {
          const { leaf } = pane
          const title = useSessions(state => state.byId?.[leaf.sessionId]?.displayTitle) || t('pane.untitled')
          const reference = useSessionReference(leaf.sessionId)
          return h('section', {
            className: 'dshsv-pane',
            'data-focused': focused || undefined,
            'data-leading': leading || undefined,
            'data-split-pane': leaf.id,
            style: { left: `${pane.x}%`, top: `${pane.y}%`, width: `${pane.w}%`, height: `${pane.h}%` },
            onPointerDownCapture: () => { if (!focused) focusLeaf(leaf.id) },
          },
          h('header', { className: 'dshsv-head', 'data-window-drag': '' },
            h('span', { className: 'dshsv-title', title }, title),
            h('span', { className: 'dshsv-menu' }, renderFactorySlot('contextMenu.button', {
              target: { kind: 'sessionHeader', value: { sessionId: leaf.sessionId } },
              label: t('pane.more'), className: 'dshsv-btn', size: 'sm',
            })),
            h('span', { className: 'dshsv-spacer' }),
            h('button', {
              type: 'button', className: 'dshsv-btn', title: t('pane.maximize'), 'aria-label': t('pane.maximize'),
              onClick: () => { maximizeLeaf(leaf.id) },
            }, h(IconMaximize)),
            h('button', {
              type: 'button', className: 'dshsv-btn', title: t('pane.close'), 'aria-label': t('pane.close'),
              onClick: () => { closeLeaf(leaf.id) },
            }, h(IconClose))),
          h('div', { className: 'dshsv-body' },
            reference === null
              ? h('span', { className: 'dshsv-loading' }, t('pane.loading'))
              : h(SessionProvider, { session: reference }, renderSlot(PANE_SLOT, { leafId: leaf.id }))),
          dragging && h(DropZone, {
            allowEdges: paneCount < MAX_PANES,
            replaceLabel: true,
            onDrop: (zone, sessionId) => {
              if (zone === 'center') replaceInPane(leaf.id, sessionId)
              else openInSplit(sessionId, zone, leaf.id)
            },
          }))
        }

        function Divider({ divider, hostRef }) {
          const [active, setActive] = useState(false)
          const { split, box } = divider
          const row = split.dir === 'row'
          const style = row
            ? { left: `${divider.x}%`, top: `${divider.y}%`, height: `${divider.len}%` }
            : { left: `${divider.x}%`, top: `${divider.y}%`, width: `${divider.len}%` }
          return h('div', {
            className: 'dshsv-divider',
            'data-dir': split.dir,
            'data-active': active || undefined,
            role: 'separator',
            'aria-orientation': row ? 'vertical' : 'horizontal',
            style,
            onDoubleClick: () => {
              const s = layout.getSnapshot()
              layout.set({ ...s, root: updateSplit(s.root, split.id, { ratio: 0.5 }) })
            },
            onPointerDown: (event) => {
              const host = hostRef.current
              if (!host) return
              event.preventDefault()
              const rect = host.getBoundingClientRect()
              event.currentTarget.setPointerCapture(event.pointerId)
              setActive(true)
              const move = (e) => {
                const pct = row
                  ? ((e.clientX - rect.left) / rect.width) * 100
                  : ((e.clientY - rect.top) / rect.height) * 100
                const ratio = row ? (pct - box.x) / box.w : (pct - box.y) / box.h
                const s = layout.getSnapshot()
                layout.set({ ...s, root: updateSplit(s.root, split.id, { ratio: Math.min(0.85, Math.max(0.15, ratio)) }) })
              }
              const up = () => {
                setActive(false)
                window.removeEventListener('pointermove', move)
                window.removeEventListener('pointerup', up)
                window.removeEventListener('pointercancel', up)
              }
              window.addEventListener('pointermove', move)
              window.addEventListener('pointerup', up)
              window.addEventListener('pointercancel', up)
            },
          })
        }

        /** Replaces the `main` slot's `conversation` cell while 2+ panes are open. */
        function SplitHost(props) {
          const state = useStore(layout)
          const dragState = useStore(drag)
          const hostRef = useRef(null)
          if (!isSplit(state.root)) return h(Style)
          const panes = []
          const dividers = []
          computeLayout(state.root, 0, 0, 100, 100, panes, dividers)
          return h('div', { ref: hostRef, className: 'dshsv-host', 'data-split-view': '' },
            h(Style),
            panes.map(pane => h(Pane, {
              key: pane.leaf.id,
              pane,
              focused: pane.leaf.id === state.focus,
              leading: pane.x < 0.01 && pane.y < 0.01,
              paneCount: panes.length,
              dragging: dragState !== null,
              SessionProvider: props.SessionProvider,
              renderSlot: props.renderSlot,
              renderFactorySlot: props.renderFactorySlot,
              useSessions: props.useSessions,
              t: props.t,
            })),
            dividers.map(divider => h(Divider, { key: divider.split.id, divider, hostRef })))
        }

        /** Sidebar rows of every chat open in a pane get the native "selected" look. */
        function RowHighlight({ state, onConversation }) {
          if (!onConversation || !isSplit(state.root)) return null
          const esc = window.CSS && window.CSS.escape ? window.CSS.escape : s => s.replace(/["\\]/g, '\\$&')
          const selectors = leavesOf(state.root).map(l => `[data-row-key="session:${esc(l.sessionId)}"]`)
          return h('style', null,
            `${selectors.join(',')}{background-color:var(--dsw-alias-interactive-bg-hover)}`)
        }

        /** Frame-wide layer: drop targets over the single (native) Conversation column. */
        function DockOverlay({ usePanelInfo }) {
          const dragState = useStore(drag)
          const state = useStore(layout)
          const onConversation = usePanelInfo(info => info.activePanelId === null)
          const show = dragState !== null && dragState.mainRect !== null && onConversation && !isSplit(state.root)
          const highlight = h(RowHighlight, { state, onConversation })
          if (!show) return h(React.Fragment, null, h(Style), highlight)
          const r = dragState.mainRect
          const allowEdges = currentMain() !== undefined && currentMain() !== dragState.sessionId
          return h(React.Fragment, null,
            h(Style),
            h('div', { className: 'dshsv-dock', style: { left: r.left, top: r.top, width: r.width, height: r.height } },
              h(DropZone, {
                allowEdges,
                replaceLabel: false,
                onDrop: (zone, sessionId) => {
                  if (zone === 'center') openSession(sessionId)
                  else openInSplit(sessionId, zone)
                },
              })))
        }

        // ---------------------------------------------------- registrations

        ctx.slots.inject('main', () => {
          let dispose = null
          const sync = () => {
            const want = isSplit(layout.getSnapshot().root)
            if (want && dispose === null) {
              dispose = ctx.slots.register({
                name: 'main',
                key: 'conversation',
                priority: -10,
                locale: NS,
                children: { [PANE_SLOT]: { kind: 'single', scope: 'session' } },
              }, SplitHost)
            } else if (!want && dispose !== null) {
              const current = dispose
              dispose = null
              current()
            }
          }
          const unsubscribe = layout.subscribe(sync)
          sync()
          return () => {
            unsubscribe()
            if (dispose !== null) { dispose(); dispose = null }
          }
        })

        ctx.slots.inject(PANE_SLOT, () => ctx.slots.register({ name: PANE_SLOT }, PaneBody))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay', id: 'split-view-dock', order: 50,
        }, DockOverlay))

        ctx.slots.inject('contextMenu.icon', function* () {
          yield ctx.slots.register({ name: 'contextMenu.icon', key: 'split-view.right' }, IconSplitRight)
          yield ctx.slots.register({ name: 'contextMenu.icon', key: 'split-view.down' }, IconSplitDown)
        })

        ctx.inject(['contextMenus'], (scope) => {
          scope.effect(() => scope.contextMenus.register({
            id: 'split-view.open',
            target: 'session',
            order: 450,
            observe: () => [layout, ctx.sessions.list, ctx.locale],
            resolve: ({ sessionId }) => {
              const state = layout.getSnapshot()
              const split = isSplit(state.root)
              const shown = split && leavesOf(state.root).some(l => l.sessionId === sessionId)
              const mainId = currentMain()
              if (shown || (!split && (mainId === undefined || mainId === sessionId))) return []
              return [
                { id: 'right', label: tr('menu.right'), icon: { key: 'split-view.right' }, separatorBefore: true, run: () => { openInSplit(sessionId, 'right') } },
                { id: 'down', label: tr('menu.down'), icon: { key: 'split-view.down' }, run: () => { openInSplit(sessionId, 'bottom') } },
              ]
            },
          }), 'split-view: Session row menu')
        })
      },
    }
  },
})
