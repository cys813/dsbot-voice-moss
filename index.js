/**
 * dsbot-voice-moss — host half.
 *
 * This plugin owns no audio pipeline and holds no key. The MOSS-Live relay
 * (WebSocket to api.mosi.cn, tool bridging, call records) lives in
 * `dsh-moss-live`, which exposes `POST /speech/call/open?embed=1&session=…`.
 * The client half only takes over the composer slot and embeds that call page.
 *
 * The host half does very little: a bundle needs a row to mount, and it adds one
 * status endpoint so a restart can be verified instead of guessed at.
 *
 * That endpoint is strictly optional. `webServer` is a sibling service, Cordis
 * only hands it over to a plugin that declares it in `inject`, and this plugin
 * must never fail to activate over a diagnostic route: the guarded block below
 * drops the route and keeps the button working.
 */

export const name = 'dsbot-voice-moss'

export const inject = ['webServer']

const STATUS_PATH = '/voice-moss/status'

const STATUS_BODY = JSON.stringify({
  plugin: 'dsbot-voice-moss',
  version: '0.2.1',
  slot: 'conversation.input.right',
  slotId: 'moss-voice',
  engine: 'dsh-moss-live',
  engineEndpoint: '/speech/call/open',
})

export function apply(ctx) {
  ctx.logger?.info?.('dsbot-voice-moss: client button registered (engine: dsh-moss-live)')

  try {
    if (!ctx.webServer?.register) return
    ctx.effect(() => ctx.webServer.register({
      kind: 'exact',
      path: STATUS_PATH,
      handler: (req, res) => {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(STATUS_BODY)
      },
    }))
  } catch (error) {
    ctx.logger?.warn?.(`dsbot-voice-moss: status route skipped (${error && error.message ? error.message : error})`)
  }
}
