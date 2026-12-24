/**
 * Stage UI for the Qwen branch — 纯 DOM，不依赖 React。
 *
 * 主干用 React 是因为它必须注册进 DSH 的客户端槽位；这条分支先做一条
 * 能单独打开的独立页面，所以这里保持零依赖，方便在浏览器里直接试。
 */

const CSS = `
.qs-mask{position:fixed;inset:0;z-index:2147483000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:24px;text-align:center;background:var(--dsw-alias-bg-layer-1,#11151c);color:var(--dsw-alias-label-primary,#f5f7fa);font:14px/1.6 system-ui,-apple-system,"PingFang SC",sans-serif}
.qs-avatars{display:flex;gap:10px;align-items:center;justify-content:center;min-height:56px}
.qs-av{width:56px;height:56px;border-radius:50%;display:grid;place-items:center;background:rgba(127,127,127,.22);font-weight:600;font-size:19px}
.qs-name{font-size:16px;font-weight:500}
.qs-status{font-size:13px;opacity:.72;min-height:18px}
.qs-caption{min-height:44px;max-width:min(560px,100%);font-size:15px;line-height:22px}
.qs-note{font-size:12px;opacity:.6;max-width:min(560px,100%)}
.qs-bar{display:flex;gap:16px;margin-top:6px}
.qs-btn{width:52px;height:52px;border-radius:50%;border:0;background:rgba(127,127,127,.22);color:inherit;cursor:pointer;font-size:13px}
.qs-btn.qs-end{background:#ff3e51;color:#fff}
.qs-mask[data-phase=speaking] .qs-av{animation:qs-breathe 1.2s ease-in-out infinite}
.qs-mask[data-phase=thinking] .qs-av{animation:qs-breathe 2.2s ease-in-out infinite}
@keyframes qs-breathe{0%,100%{transform:scale(1)}50%{transform:scale(1.08)}}
`

export function mountStage({ bots = ['你'], name = '实时语音' } = {}) {
  if (!document.getElementById('qs-style')) {
    const style = document.createElement('style')
    style.id = 'qs-style'
    style.textContent = CSS
    document.head.appendChild(style)
  }

  const mask = document.createElement('div')
  mask.className = 'qs-mask'
  mask.dataset.phase = 'idle'
  mask.setAttribute('role', 'dialog')

  const avatars = document.createElement('div')
  avatars.className = 'qs-avatars'
  for (const bot of bots.slice(0, 8)) {
    const item = document.createElement('span')
    item.className = 'qs-av'
    item.textContent = String(bot).trim().slice(0, 1).toUpperCase() || '·'
    avatars.appendChild(item)
  }

  const nameEl = document.createElement('div')
  nameEl.className = 'qs-name'
  nameEl.textContent = name

  const statusEl = document.createElement('div')
  statusEl.className = 'qs-status'

  const captionEl = document.createElement('div')
  captionEl.className = 'qs-caption'

  const noteEl = document.createElement('div')
  noteEl.className = 'qs-note'

  const bar = document.createElement('div')
  bar.className = 'qs-bar'
  const end = document.createElement('button')
  end.className = 'qs-btn qs-end'
  end.type = 'button'
  end.textContent = '结束'
  bar.appendChild(end)

  mask.append(avatars, nameEl, statusEl, captionEl, noteEl, bar)
  document.body.appendChild(mask)

  const captionLines = []
  const listeners = new Set()

  return {
    phase(value) { mask.dataset.phase = value },
    caption(text, partial = false) {
      if (!text) return
      captionLines.push({ text, partial })
      const tail = captionLines.slice(-3).map(item => item.text).join(' ')
      captionEl.textContent = tail.slice(-160)
    },
    note(text) { noteEl.textContent = text || '' },
    onEnd(fn) { listeners.add(fn); end.addEventListener('click', fn) },
    destroy() {
      for (const fn of listeners) end.removeEventListener('click', fn)
      listeners.clear()
      mask.remove()
    },
  }
}
