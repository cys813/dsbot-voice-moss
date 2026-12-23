/**
 * dsbot-voice-moss — client half.
 *
 * DS Bot ships a half-duplex voice button in the DSH client slot
 * `conversation.input.right` (id `bot-voice`): dictate → send → read the reply
 * back. This plugin registers its own button in the same slot, opens the
 * MOSS-Live full-duplex call behind it, and hides the buttons it replaces:
 *
 *   .bt-voice  — DS Bot's own voice-chat button
 *   .dsa-group — the phone button dsh-moss-live's own client adds on the left
 *
 * The call UI is a stage shaped like DS Bot's own voice pane (ring, status line,
 * caption, round controls under it) rather than a corner panel. The MOSS call
 * page is served from this very origin (`/speech/app/product/embed.html`), so
 * when the browser lets us reach its document we hide its chrome and drive it
 * from here: status dot → phase, transcript → caption, and our buttons forward
 * clicks to its `#start` / `#stop` / `#mute`. If that access ever fails (the
 * engine moves off-origin), the stage falls back to showing the page itself.
 *
 * Audio capture stays in this page: the shell denies getUserMedia inside frames,
 * so we capture here and hand the stream to the call page as `__dshMicStream`.
 */
window.__ModuleLoader__.load({
  id: 'dsbot-voice-moss',
  factory(require) {
    const React = require('react')
    const { useCallback, useEffect, useRef, useState } = React
    const h = React.createElement

    let createPortal = null
    try {
      createPortal = require('react-dom').createPortal
    } catch {
      createPortal = null
    }

    const SLOT = 'conversation.input.right'
    const ID = 'moss-voice'
    const ORDER = 101
    const POLL_MS = 400

    const CSS = `
.mvm-trigger{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.mvm-trigger:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.mvm-trigger:disabled{opacity:.4;cursor:default}
.mvm-trigger:focus-visible{outline:2px solid var(--dsw-alias-border-selected,#2f6df6);outline-offset:1px}
.mvm-trigger svg{width:17px;height:17px;display:block}
.mvm-trigger.mvm-live{color:var(--dsw-alias-state-success-primary,#22c55e)}
.mvm-trigger.mvm-busy svg{animation:mvm-pulse 1s ease-in-out infinite}
@keyframes mvm-pulse{0%,100%{opacity:.35}50%{opacity:1}}
@media (prefers-reduced-motion: reduce){.mvm-trigger.mvm-busy svg{animation:none}}

/* The stage: same skeleton as DS Bot's own voice pane. */
.mvm-stage{position:fixed;inset:0;z-index:2147483000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:24px;text-align:center;background:var(--dsw-alias-bg-layer-1,#fff);animation:mvm-fade .2s ease-out}
/* Middle of the stage: the team's bots, one avatar each. */
.mvm-avatars{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:center;max-width:min(440px,100%);min-height:72px;margin-bottom:6px}
.mvm-av{width:56px;height:56px;border-radius:50%;object-fit:cover;display:grid;place-items:center;background:var(--dsw-alias-interactive-bg-hover,#f2f2f2);color:var(--dsw-alias-label-primary,#111);font-size:19px;font-weight:600;line-height:1;overflow:hidden;box-shadow:0 0 0 0 rgba(34,197,94,0);transition:transform .18s ease,box-shadow .18s ease}
.mvm-av-img{width:100%;height:100%;object-fit:cover;display:block}
.mvm-stage[data-phase=speaking] .mvm-av{animation:mvm-breathe 1.5s ease-in-out infinite}
.mvm-stage[data-phase=thinking] .mvm-av{animation:mvm-breathe 2.6s ease-in-out infinite}
.mvm-av:first-child{box-shadow:0 0 0 2px var(--dsw-alias-state-success-primary,#22c55e)}
@keyframes mvm-breathe{0%,100%{transform:scale(1)}50%{transform:scale(1.08)}}
@keyframes mvm-speak{0%,100%{transform:scale(1.04)}30%{transform:scale(1.2)}60%{transform:scale(1.1)}}
.mvm-name{font-size:16px;line-height:22px;font-weight:500;color:var(--dsw-alias-label-primary,#111)}
.mvm-status{font-size:13px;line-height:18px;color:var(--dsw-alias-label-secondary,#666);min-height:18px}
.mvm-caption{min-height:44px;max-width:min(560px,100%);font-size:15px;line-height:22px;color:var(--dsw-alias-label-primary,#111);display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden;animation:mvm-blur .25s ease-out}
.mvm-note{font-size:12px;color:var(--dsw-alias-state-error-primary,#dc2626)}
.mvm-bar{display:flex;gap:16px;align-items:center;justify-content:center;padding:0 0 32px;margin-top:4px}
.mvm-btn{position:relative;width:52px;height:52px;border-radius:50%;border:0;background:var(--dsw-alias-interactive-bg-hover,#f2f2f2);color:var(--dsw-alias-label-primary,#111);display:grid;place-items:center;cursor:pointer;transition:background-color .15s ease,transform .12s ease}
.mvm-btn:hover{background:var(--dsw-alias-interactive-bg-active,#e8e8e8)}
.mvm-btn:active{transform:scale(.94)}
.mvm-btn:disabled{opacity:.45;cursor:default}
.mvm-btn.mvm-end{background:#ff3e51;color:#fff}
.mvm-btn.mvm-end:hover{background:#e02135}
.mvm-btn.mvm-on{background:var(--dsw-alias-label-primary,#111);color:var(--dsw-alias-bg-layer-1,#fff)}
.mvm-pill{height:44px;padding:0 26px;border:0;border-radius:22px;background:var(--dsw-alias-label-primary,#111);color:var(--dsw-alias-bg-layer-1,#fff);font:inherit;font-size:14px;cursor:pointer}
.mvm-pill:disabled{opacity:.5;cursor:default}
.mvm-close{position:absolute;top:calc(12px + env(safe-area-inset-top,0px));right:12px;width:34px;height:34px;display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:50%;background:var(--dsw-alias-interactive-bg-hover,#f2f2f2);color:var(--dsw-alias-label-secondary,#666);cursor:pointer}
.mvm-close svg{width:16px;height:16px;display:block}
/* Hidden while we mirror it; also the fallback card when same-origin access fails. */
.mvm-frame{position:absolute;inset:0;width:100%;height:100%;border:0;opacity:0;pointer-events:none}
.mvm-frame.mvm-shown{position:relative;inset:auto;width:min(420px,100%);height:min(520px,70vh);opacity:1;pointer-events:auto;border:1px solid var(--dsw-alias-border-l3,#ddd);border-radius:var(--dsw-radius-lg,16px);overflow:hidden}
.mvm-state{display:flex;flex-direction:column;gap:10px;align-items:center;justify-content:center;max-width:min(420px,100%);font-size:12px;line-height:1.7;color:var(--dsw-alias-label-secondary,#666)}
.mvm-state.mvm-err{color:var(--dsw-alias-state-error-primary,#dc2626)}
.mvm-actions{display:flex;gap:8px;flex-wrap:wrap;justify-content:center}
.mvm-small{height:30px;padding:0 14px;border:1px solid var(--dsw-alias-border-l3,#ddd);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#111);font-size:12px;cursor:pointer}
@keyframes mvm-fade{from{opacity:0}to{opacity:1}}
@keyframes mvm-blur{from{opacity:0;filter:blur(2px)}to{opacity:1;filter:none}}
@media (prefers-reduced-motion: reduce){.mvm-stage,.mvm-caption,.mvm-ring{animation:none!important}}

/* Hand-over: the two buttons this plugin replaces. */
.bt-voice{display:none !important}
.dsa-group{display:none !important}
`

    // Chrome we take over from the call page, so the stage owns the layout.
    const PAGE_STYLE = `
html,body{background:transparent !important}
.call{padding:0 !important;gap:0 !important}
.row.status,.controls,.hint,.empty{display:none !important}
.log{padding:0 !important;gap:6px !important}
`

    const PHONE = 'M6.6 3.8c.9 0 1.7.6 1.9 1.5l.7 2.5c.2.8 0 1.6-.6 2.1l-1.2 1.1a13.8 13.8 0 0 0 5.6 5.6l1.1-1.2c.5-.6 1.3-.8 2.1-.6l2.5.7c.9.2 1.5 1 1.5 1.9v1.5c0 1.4-1.1 2.5-2.5 2.5C10.6 21.4 2.6 13.4 2.6 5.9c0-1.4 1.1-2.5 2.5-2.5h1.5Z'
    const CLOSE = 'M7 7l10 10M17 7L7 17'
    const MIC = 'M12 4.5a2.6 2.6 0 0 1 2.6 2.6v4.3a2.6 2.6 0 0 1-5.2 0V7.1A2.6 2.6 0 0 1 12 4.5ZM6.5 11a5.5 5.5 0 0 0 11 0M12 16.5V20'

    function icon(path, size = 16) {
      return h('svg', { viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true', width: size, height: size },
        h('path', { d: path, stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    const PHASE_OF_DOT = { connecting: 'thinking', speaking: 'speaking', live: 'live' }

    /** One avatar circle: the Bot's own picture when it has one, else its initial. */
    function Avatar({ bot }) {
      const src = typeof bot?.avatar === 'string' && bot.avatar.startsWith('data:image') ? bot.avatar : ''
      if (src) return h('span', { className: 'mvm-av' },
        h('img', { className: 'mvm-av-img', src, alt: String(bot?.name || ''), loading: 'lazy' }))
      const name = String(bot?.name || '').trim()
      return h('span', { className: 'mvm-av' }, name ? Array.from(name)[0].toUpperCase() : '·')
    }

    /** Preferred source: DS Bot hands slot entries its live team roster. */
    function RosterRow({ useRoster }) {
      const snapshot = useRoster(state => state)
      const bots = snapshot && snapshot.byId ? Object.values(snapshot.byId).filter(Boolean) : []
      if (!bots.length) return h(DomRow)
      return h('div', { className: 'mvm-avatars' },
        bots.slice(0, 8).map((bot, index) => h(Avatar, { key: bot.id || index, bot })))
    }

    /** Fallback: read the avatar images DS Bot already rendered in its own chrome. */
    function DomRow() {
      const [bots, setBots] = useState([])
      useEffect(() => {
        const read = () => {
          const found = []
          const seen = new Set()
          for (const img of document.querySelectorAll('img')) {
            const src = img.getAttribute('src') || ''
            if (!src.startsWith('data:image') || seen.has(src)) continue
            const host = img.closest('.bt-mark-img, [class*="bt-mark"], [class*="bt-sidebar"], [class*="bt-cluster"]')
            if (!host) continue
            seen.add(src)
            found.push({ src, name: img.getAttribute('alt') || '' })
          }
          if (found.length) setBots(found.slice(0, 8))
        }
        read()
        const timer = setInterval(read, 1500)
        return () => clearInterval(timer)
      }, [])
      if (!bots.length) {
        return h('div', { className: 'mvm-avatars' }, h('span', { className: 'mvm-av' }, '·'))
      }
      return h('div', { className: 'mvm-avatars' },
        bots.map(item => h(Avatar, { key: item.src, bot: { name: item.name, avatar: item.src } })))
    }

    function BotsRow({ useRoster }) {
      return typeof useRoster === 'function' ? h(RosterRow, { useRoster }) : h(DomRow)
    }

    function MossVoiceButton({ sessionId, useRoster }) {
      const [open, setOpen] = useState(false)
      const [busy, setBusy] = useState(false)
      const [src, setSrc] = useState('')
      const [error, setError] = useState('')
      const [micError, setMicError] = useState('')
      const [frameFailed, setFrameFailed] = useState(false)
      // Mirrored call state: 'idle' until the page reports itself in a call.
      const [mirror, setMirror] = useState({ ready: false, phase: 'idle', label: '', caption: '', active: false, muted: false })

      const streamRef = useRef(null)
      const frameRef = useRef(null)
      const docRef = useRef(null)
      const runRef = useRef(0)
      const prevSession = useRef(sessionId)

      const stopMic = useCallback(() => {
        const stream = streamRef.current
        streamRef.current = null
        if (!stream) return
        for (const track of stream.getTracks()) track.stop()
      }, [])

      const hangUp = useCallback(() => {
        runRef.current += 1
        try {
          const doc = docRef.current
          if (doc && !doc.getElementById('stop').hidden) doc.getElementById('stop').click()
        } catch { /* already gone */ }
        docRef.current = null
        stopMic()
        setOpen(false)
        setSrc('')
        setError('')
        setMicError('')
        setFrameFailed(false)
        setBusy(false)
        setMirror({ ready: false, phase: 'idle', label: '', caption: '', active: false, muted: false })
      }, [stopMic])

      useEffect(() => () => {
        runRef.current += 1
        stopMic()
      }, [stopMic])

      useEffect(() => {
        if (prevSession.current === sessionId) return
        prevSession.current = sessionId
        hangUp()
      }, [sessionId, hangUp])

      useEffect(() => {
        if (!open) return undefined
        const onKey = event => {
          if (event.key !== 'Escape') return
          event.stopPropagation()
          hangUp()
        }
        window.addEventListener('keydown', onKey, true)
        return () => window.removeEventListener('keydown', onKey, true)
      }, [open, hangUp])

      const begin = useCallback(async ({ skipMic = false } = {}) => {
        if (!sessionId) return
        const run = runRef.current + 1
        runRef.current = run
        setBusy(true)
        setError('')
        setMicError('')
        setFrameFailed(false)
        setSrc('')
        setOpen(true)

        if (!skipMic) {
          let stream = null
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
            })
          } catch (cause) {
            if (run !== runRef.current) return
            const causeName = cause && cause.name ? cause.name : 'Error'
            setMicError(causeName === 'NotAllowedError'
              ? '没有麦克风权限：在系统设置里允许 DSH 使用麦克风，然后重试。'
              : causeName === 'NotFoundError'
                ? '没有找到麦克风：接上输入设备后重试。'
                : `麦克风不可用（${causeName}）：检查系统输入设备与权限后重试。`)
            setBusy(false)
            return
          }
          if (run !== runRef.current) {
            for (const track of stream.getTracks()) track.stop()
            return
          }
          stopMic()
          streamRef.current = stream
        } else {
          stopMic()
        }

        try {
          const response = await fetch(`/speech/call/open?embed=1&session=${encodeURIComponent(sessionId)}`, { method: 'POST' })
          const payload = await response.json().catch(() => ({}))
          if (run !== runRef.current) return
          // 404: the route is gone. 405: the same path fell through to the
          // host's GET-only static handler — both mean the engine is not running.
          if (response.status === 404 || response.status === 405) {
            throw new Error('MOSS 引擎没在跑：在 设置 → 插件 里启用 dsh-moss-live，然后重启应用再试（现在只看到宿主兜底路由回了 405/404）。')
          }
          if (!response.ok || !payload.url) throw new Error(payload?.error?.message || `启动失败（HTTP ${response.status}）`)
          setSrc(payload.url)
        } catch (cause) {
          if (run !== runRef.current) return
          setError(String(cause && cause.message ? cause.message : cause))
          stopMic()
        } finally {
          if (run === runRef.current) setBusy(false)
        }
      }, [sessionId, stopMic])

      const openCall = useCallback(() => {
        if (src) {
          setOpen(true)
          return
        }
        void begin()
      }, [src, begin])

      /** Take over the call page's own chrome and start mirroring its state. */
      const adopt = useCallback(() => {
        const frame = frameRef.current
        if (!frame) return
        let doc = null
        try {
          doc = frame.contentDocument
          if (!doc || !doc.body) throw new Error('no document')
          const style = doc.createElement('style')
          style.dataset.dsbotVoiceMoss = 'true'
          style.textContent = PAGE_STYLE
          doc.head.appendChild(style)
        } catch {
          docRef.current = null
          setMirror(current => ({ ...current, ready: false }))
          return
        }
        // Hand the microphone to the page after we prove we can reach it.
        try {
          frame.contentWindow.__dshMicStream = streamRef.current || undefined
        } catch { /* page captures on its own */ }
        docRef.current = doc
        setMirror(current => ({ ...current, ready: true }))
      }, [])

      // Mirror status, transcript and call state out of the page.
      useEffect(() => {
        if (!open || !mirror.ready) return undefined
        const read = () => {
          const doc = docRef.current
          if (!doc) return
          try {
            const dot = doc.getElementById('dot')
            const label = doc.getElementById('label')
            const stop = doc.getElementById('stop')
            const mute = doc.getElementById('mute')
            const messages = doc.querySelectorAll('.log .msg')
            const last = messages.length ? messages[messages.length - 1] : null
            const partial = doc.querySelector('.log .msg.partial')
            const phase = PHASE_OF_DOT[(dot && dot.className.replace('dot', '').trim()) || ''] || 'idle'
            const next = {
              ready: true,
              phase,
              label: (label && label.textContent) || '',
              caption: ((partial || last) && (partial || last).textContent) || '',
              active: Boolean(stop) && !stop.hidden,
              muted: Boolean(mute) && !mute.hidden && mute.getAttribute('aria-pressed') === 'true',
            }
            setMirror(current => (
              current.phase === next.phase
              && current.label === next.label
              && current.caption === next.caption
              && current.active === next.active
              && current.muted === next.muted
            ) ? current : next)
          } catch {
            docRef.current = null
            setMirror(current => ({ ...current, ready: false }))
          }
        }
        read()
        const timer = setInterval(read, POLL_MS)
        return () => clearInterval(timer)
      }, [open, mirror.ready])

      /** Forward a click into the call page: real state changes happen there. */
      const press = useCallback(elementId => {
        try {
          const button = docRef.current?.getElementById(elementId)
          if (button && !button.hidden && !button.disabled) button.click()
        } catch { /* page gone */ }
      }, [])

      const inCall = Boolean(src)
      const label = inCall ? '返回实时语音舞台' : '实时语音（MOSS-Live 全双工）'
      // The call page stays invisible on purpose: its own chrome is what made the
      // stage look like a box. If we cannot reach its document we say so and offer
      // the page in a separate window instead of painting it in the middle.
      const blocked = inCall && (!mirror.ready || frameFailed)
      const phase = mirror.ready ? mirror.phase : (busy ? 'thinking' : 'idle')
      const caption = mirror.caption || (mirror.active ? '正在听你说…' : '点「开始对话」，然后直接说话。')
      const status = mirror.label || (busy ? '正在接通…' : inCall ? '就绪' : '')

      let body
      if (error) {
        body = h('div', { className: 'mvm-state mvm-err', role: 'alert' },
          h('span', null, error),
          h('div', { className: 'mvm-actions' },
            h('button', { type: 'button', className: 'mvm-small', onClick: () => void begin() }, '重试')))
      } else if (micError) {
        body = h('div', { className: 'mvm-state mvm-err', role: 'alert' },
          h('span', null, micError),
          h('div', { className: 'mvm-actions' },
            h('button', { type: 'button', className: 'mvm-small', onClick: () => void begin() }, '重试'),
            h('button', { type: 'button', className: 'mvm-small', onClick: () => void begin({ skipMic: true }) }, '仍然打开（页面内申请麦克风）')))
      } else if (!inCall) {
        body = h('div', { className: 'mvm-state', role: 'status' }, busy ? '正在接通…' : '准备中…')
      } else {
        body = h(React.Fragment, null,
          h(BotsRow, { useRoster }),
          h('div', { className: 'mvm-name' }, '实时语音'),
          h('div', { className: 'mvm-status', role: 'status', 'aria-live': 'polite' }, status),
          h('div', { className: 'mvm-caption', key: caption.slice(0, 12) }, caption),
          h('div', { className: 'mvm-bar' },
            mirror.active
              ? h(React.Fragment, null,
                h('button', {
                  type: 'button',
                  className: 'mvm-btn' + (mirror.muted ? ' mvm-on' : ''),
                  title: mirror.muted ? '取消静音' : '静音',
                  'aria-label': mirror.muted ? '取消静音' : '静音',
                  'aria-pressed': mirror.muted,
                  onClick: () => press('mute'),
                }, icon(MIC, 20)),
                h('button', {
                  type: 'button',
                  className: 'mvm-btn mvm-end',
                  title: '结束通话',
                  'aria-label': '结束通话',
                  onClick: hangUp,
                }, icon(CLOSE, 20)))
              : h('button', {
                type: 'button',
                className: 'mvm-pill',
                disabled: busy || !mirror.ready,
                onClick: () => press('start'),
              }, busy ? '正在接通…' : mirror.ready ? '开始对话' : '正在准备通话页…')))
      }

      const frame = inCall
        ? h('iframe', {
          ref: frameRef,
          src,
          title: 'MOSS-Live 实时语音',
          allow: 'microphone; autoplay; clipboard-write',
          referrerPolicy: 'no-referrer',
          className: 'mvm-frame',
          onLoad: adopt,
          onError: () => setFrameFailed(true),
        })
        : null

      const stage = open
        ? h('div', {
          className: 'mvm-stage',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': '实时语音',
          'data-phase': phase,
        },
        h('button', {
          type: 'button',
          className: 'mvm-close',
          title: '关闭',
          'aria-label': '关闭',
          onClick: hangUp,
        }, icon(CLOSE, 15)),
        blocked ? h('div', { className: 'mvm-note', role: 'note' },
          '通话页不能在这里接管（跨源或加载失败）。',
          h('button', {
            type: 'button',
            className: 'mvm-small',
            style: { marginLeft: '8px' },
            onClick: () => { try { window.open(src, 'dsh-moss-call') } catch { /* popup blocked */ } },
          }, '在新窗口打开')) : null,
        body,
        frame)
        : null

      return h(React.Fragment, null,
        h('button', {
          type: 'button',
          className: 'mvm-trigger' + (busy || inCall ? ' mvm-busy' : '') + (inCall ? ' mvm-live' : ''),
          title: label,
          'aria-label': label,
          disabled: !sessionId || busy,
          onClick: openCall,
        }, icon(PHONE, 17)),
        stage ? (createPortal ? createPortal(stage, document.body) : stage) : null)
    }

    MossVoiceButton.displayName = 'MossVoiceButton'

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.effect(() => {
          const style = document.createElement('style')
          style.dataset.dsbotVoiceMoss = 'true'
          style.textContent = CSS
          document.head.appendChild(style)
          return () => style.remove()
        })

        console.info('[dsbot-voice-moss] mounted')
        ctx.slots.inject(SLOT, () => ctx.slots.register({ name: SLOT, id: ID, order: ORDER }, props => h(MossVoiceButton, props)))
      },
    }
  },
})
