/**
 * dsbot-voice-moss — client half.
 *
 * DS Bot registers its own voice-chat button into the DSH client slot
 * `conversation.input.right` with id `bot-voice`. That button is half duplex:
 * dictate → send → read the reply back. This plugin registers a button in the
 * same slot that instead opens the MOSS-Live full-duplex call page, and hides
 * the two buttons it replaces:
 *
 *   .bt-voice  — DS Bot's own voice-chat button
 *   .dsa-group — the phone button that dsh-moss-live's client adds on the left
 *
 * The relay, the API key and the tool bridging stay in dsh-moss-live; this
 * file only calls `POST /speech/call/open?embed=1&session=…` and embeds the
 * returned same-origin call page, handing it the microphone stream the parent
 * page captured (the call page is same-origin but the shell denies
 * getUserMedia inside frames).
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

.mvm-panel{position:fixed;right:16px;bottom:calc(96px + env(safe-area-inset-bottom,0px));z-index:2147483000;width:min(380px,calc(100vw - 24px));height:min(520px,calc(100vh - 150px));display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l3,#ddd);border-radius:var(--dsw-radius-lg,16px);background:var(--dsw-alias-bg-layer-1,#fff);box-shadow:0 24px 70px rgba(0,0,0,.35);overflow:hidden}
.mvm-head{display:flex;align-items:center;gap:8px;padding:8px 8px 8px 12px;border-bottom:1px solid var(--dsw-alias-border-l2,#eee);flex:none}
.mvm-title{font-size:13px;line-height:20px;font-weight:600;color:var(--dsw-alias-label-primary,#111);white-space:nowrap}
.mvm-sub{font-size:12px;color:var(--dsw-alias-label-tertiary,#999);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mvm-head .mvm-spacer{flex:1}
.mvm-icon{width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary,#666);cursor:pointer}
.mvm-icon:hover{background:var(--dsw-alias-interactive-bg-hover,#f2f2f2);color:var(--dsw-alias-label-primary,#111)}
.mvm-icon svg{width:16px;height:16px;display:block}
.mvm-body{flex:1;min-height:0;position:relative;display:flex;flex-direction:column}
.mvm-body iframe{width:100%;height:100%;border:0;display:block;background:transparent}
.mvm-state{flex:1;display:flex;flex-direction:column;gap:10px;align-items:center;justify-content:center;padding:22px;text-align:center;font-size:12px;line-height:1.7;color:var(--dsw-alias-label-secondary,#666)}
.mvm-state.mvm-err{color:var(--dsw-alias-state-error-primary,#dc2626)}
.mvm-actions{display:flex;gap:8px;flex-wrap:wrap;justify-content:center}
.mvm-button{height:28px;padding:0 12px;border:1px solid var(--dsw-alias-border-l3,#ddd);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#111);font-size:12px;line-height:26px;cursor:pointer}
.mvm-button:hover{background:var(--dsw-alias-interactive-bg-hover,#f2f2f2)}
.mvm-button.mvm-primary{background:var(--dsw-alias-label-primary,#111);border-color:transparent;color:var(--dsw-alias-bg-layer-1,#fff)}
.mvm-hint{font-size:11px;color:var(--dsw-alias-label-tertiary,#999)}
.mvm-away{position:absolute;inset:0}

/* Hand-over: the two buttons this plugin replaces. */
.bt-voice{display:none !important}
.dsa-group{display:none !important}
`

    const PHONE = 'M6.6 3.8c.9 0 1.7.6 1.9 1.5l.7 2.5c.2.8 0 1.6-.6 2.1l-1.2 1.1a13.8 13.8 0 0 0 5.6 5.6l1.1-1.2c.5-.6 1.3-.8 2.1-.6l2.5.7c.9.2 1.5 1 1.5 1.9v1.5c0 1.4-1.1 2.5-2.5 2.5C10.6 21.4 2.6 13.4 2.6 5.9c0-1.4 1.1-2.5 2.5-2.5h1.5Z'
    const CLOSE = 'M7 7l10 10M17 7L7 17'

    function icon(path, size = 16) {
      return h('svg', { viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true', width: size, height: size },
        h('path', { d: path, stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function MossVoiceButton({ sessionId }) {
      const [open, setOpen] = useState(false)
      const [busy, setBusy] = useState(false)
      const [src, setSrc] = useState('')
      const [error, setError] = useState('')
      const [micError, setMicError] = useState('')

      const streamRef = useRef(null)
      const frameRef = useRef(null)
      const panelRef = useRef(null)
      const triggerRef = useRef(null)
      // Every begin/hang-up bumps this; a resume that finds a newer value is
      // stale and must clean up instead of touching state or the microphone.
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
        stopMic()
        setOpen(false)
        setSrc('')
        setError('')
        setMicError('')
        setBusy(false)
        try { triggerRef.current?.focus?.() } catch { /* unmounted */ }
      }, [stopMic])

      // An unmounting button (session switch, plugin reload) must not leave the
      // microphone open: the call page never owns the capture stream.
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

      const handMicToFrame = useCallback(() => {
        const frame = frameRef.current
        const stream = streamRef.current
        if (!frame || !stream) return
        try {
          frame.contentWindow.__dshMicStream = stream
        } catch {
          // Cross-origin or not loaded yet: the page falls back to its own capture.
        }
      }, [])

      const begin = useCallback(async ({ skipMic = false } = {}) => {
        if (!sessionId) return
        const run = runRef.current + 1
        runRef.current = run
        setBusy(true)
        setError('')
        setMicError('')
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
          if (response.status === 404) {
            throw new Error('MOSS 引擎没在跑：在 设置 → 插件 里启用 dsh-moss-live，重启应用后再试。')
          }
          if (!response.ok || !payload.url) {
            throw new Error(payload?.error?.message || `启动失败（HTTP ${response.status}）`)
          }
          setSrc(payload.url)
        } catch (cause) {
          if (run !== runRef.current) return
          setError(String(cause && cause.message ? cause.message : cause))
          // A call that never opened must not keep the microphone.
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

      const inCall = Boolean(src)
      const label = inCall ? '返回实时语音面板' : '实时语音（MOSS-Live 全双工）'

      let body
      if (error) {
        body = h('div', { className: 'mvm-state mvm-err', role: 'alert' },
          h('span', null, error),
          h('div', { className: 'mvm-actions' },
            h('button', { type: 'button', className: 'mvm-button mvm-primary', onClick: () => void begin() }, '重试')))
      } else if (micError) {
        body = h('div', { className: 'mvm-state mvm-err', role: 'alert' },
          h('span', null, micError),
          h('div', { className: 'mvm-actions' },
            h('button', { type: 'button', className: 'mvm-button mvm-primary', onClick: () => void begin() }, '重试'),
            h('button', { type: 'button', className: 'mvm-button', onClick: () => void begin({ skipMic: true }) }, '仍然打开（页面内申请麦克风）')))
      } else if (src) {
        body = h('iframe', {
          ref: frameRef,
          src,
          title: 'MOSS-Live 实时语音',
          allow: 'microphone; autoplay; clipboard-write',
          referrerPolicy: 'no-referrer',
          onLoad: handMicToFrame,
          onError: () => setError('通话页加载失败：确认 dsh-moss-live 的中继在运行，然后重试。'),
        })
      } else {
        body = h('div', { className: 'mvm-state', role: 'status' }, busy ? '正在接通…' : '准备中…')
      }

      const panel = open
        ? h('div', {
          className: 'mvm-panel',
          role: 'dialog',
          'aria-modal': 'false',
          'aria-label': 'MOSS-Live 实时语音',
          ref: panelRef,
          tabIndex: -1,
        },
        h('div', { className: 'mvm-head' },
          h('span', { className: 'mvm-title' }, '实时语音'),
          h('span', { className: 'mvm-sub' }, inCall ? 'MOSS-Live' : ''),
          h('span', { className: 'mvm-spacer' }),
          h('button', {
            type: 'button',
            className: 'mvm-icon',
            title: inCall ? '挂断并关闭' : '取消',
            'aria-label': inCall ? '挂断并关闭' : '取消',
            onClick: hangUp,
          }, icon(CLOSE, 15))),
        h('div', { className: 'mvm-body' }, body),
        h('div', { className: 'mvm-hint', style: { padding: '6px 12px 10px', textAlign: 'center' } },
          inCall ? '说话即可，随时打断；挂断后记录写入通话历史。' : '引擎：dsh-moss-live'))
        : null

      return h(React.Fragment, null,
        h('button', {
          ref: triggerRef,
          type: 'button',
          className: 'mvm-trigger' + (busy || inCall ? ' mvm-busy' : '') + (inCall ? ' mvm-live' : ''),
          title: label,
          'aria-label': label,
          disabled: !sessionId || busy,
          onClick: openCall,
        }, icon(PHONE, 17)),
        panel ? (createPortal ? createPortal(panel, document.body) : panel) : null)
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
