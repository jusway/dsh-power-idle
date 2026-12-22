/**
 * Idle power saver — client half.
 *
 * One row inside the sidebar panel list's "More" menu (slot
 * `sidebar.panellist.actions`): "sleep after work, once". Clicking it arms one
 * cycle on the Host and closes the menu; the Host consumes the arm when it
 * performs the power action, so after the machine wakes the row is off again.
 *
 * The row copies the host menu-row geometry and tokens instead of importing a
 * Harness client package.
 */

window.__ModuleLoader__.load({
  id: 'dsh-power-idle',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const STATUS_URL = new URL('/dsh-power-idle/status', document.baseURI).pathname
    const ARM_URL = new URL('/dsh-power-idle/arm', document.baseURI).pathname

    const TEXT = {
      en: {
        off: 'Sleep after work, once',
        on: 'Armed once: sleeps when idle — click to cancel',
        disabled: 'Sleep after work is switched off in its config',
        loading: 'Sleep after work…',
        unreachable: 'Sleep after work is not reachable',
        pending: 'Switching…',
        detailWaiting: 'Waiting for a human',
        detailIdle: 'idle',
        detailRunning: 'running',
      },
      zh: {
        off: '下班自动休眠（一次性）',
        on: '值守中：空闲后自动休眠（点一下取消）',
        disabled: '自动休眠插件已按配置关闭',
        loading: '下班自动休眠…',
        unreachable: '连不上自动休眠插件',
        pending: '正在切换…',
        detailWaiting: '有会话在等你',
        detailIdle: '已空闲',
        detailRunning: '在跑',
      },
    }

    /** Host menu-row geometry, copied from the shell's Menu.module.css. */
    const ROW_CSS = [
      '.dshPowerIdleWrap{position:relative}',
      '.dshPowerIdleRow{width:100%;min-height:var(--dsh-menu-row-height,34px);border-radius:var(--dsw-radius-md,6px);',
      'cursor:pointer;color:var(--dsw-alias-label-primary);text-align:left;background:0 0;border:none;',
      'align-items:center;gap:6px;padding:6px 8px;font-size:13px;line-height:20px;display:flex}',
      '@media (hover:hover){.dshPowerIdleRow:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14))}}',
      '.dshPowerIdleRow:focus-visible:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14));outline:none}',
      '.dshPowerIdleRow:disabled{opacity:.4;cursor:not-allowed}',
      '.dshPowerIdleIcon{width:14px;height:14px;color:var(--dsw-alias-menu-icon,var(--dsw-alias-label-secondary));',
      'flex:none;justify-content:center;align-items:center;display:inline-flex}',
      '.dshPowerIdleIcon svg,.dshPowerIdleCheck{width:14px;height:14px}',
      '.dshPowerIdleRow[data-armed="yes"] .dshPowerIdleIcon{color:var(--dsw-alias-brand-primary)}',
      '.dshPowerIdleLabel{text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0;overflow:hidden}',
      '.dshPowerIdleCheck{color:var(--dsw-alias-brand-primary);flex:none}',
    ].join('')

    function MoonGlyph() {
      return h(
        'svg',
        { width: 14, height: 14, viewBox: '0 0 16 16', 'aria-hidden': true, style: { display: 'block' } },
        h(
          'defs',
          { key: 'defs' },
          h(
            'mask',
            { id: 'dsh-power-idle-moon-cut', maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: 16, height: 16 },
            h('rect', { x: 0, y: 0, width: 16, height: 16, fill: '#ffffff' }),
            h('circle', { cx: 10.1, cy: 7.1, r: 4.7, fill: '#000000' }),
          ),
        ),
        h('circle', {
          key: 'disc',
          cx: 8,
          cy: 8,
          r: 5.7,
          fill: 'currentColor',
          mask: 'url(#dsh-power-idle-moon-cut)',
        }),
      )
    }

    function CheckGlyph() {
      return h(
        'svg',
        { viewBox: '0 0 14 14', 'aria-hidden': true, style: { display: 'block' }, fill: 'none' },
        h('path', {
          d: 'M2.8 7.3l2.6 2.6 5.8-6',
          stroke: 'currentColor',
          strokeWidth: 1.7,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      )
    }

    function PowerIdleRow(props) {
      const text = props.textNow()
      const [state, setState] = React.useState(null)
      const [pending, setPending] = React.useState(false)
      const [error, setError] = React.useState(null)

      React.useEffect(() => {
        let alive = true
        const load = async () => {
          try {
            const response = await fetch(STATUS_URL, { cache: 'no-store', credentials: 'same-origin' })
            if (!response.ok) throw new Error('HTTP ' + response.status)
            const body = await response.json()
            if (!alive) return
            setState(body)
            setError(null)
          } catch (cause) {
            if (alive) setError(String((cause && cause.message) || cause))
          }
        }
        void load()
        return () => {
          alive = false
        }
      }, [])

      const armed = Boolean(state && state.armed)
      const enabled = !state || state.enabled !== false
      const ready = state !== null || error !== null
      const waiting = state && Array.isArray(state.waitingSessions) ? state.waitingSessions.length : 0
      const running = state && Array.isArray(state.runningSessions) ? state.runningSessions.length : 0
      const jobs = state && Array.isArray(state.busyJobs) ? state.busyJobs.length : 0

      const dismiss = typeof props.onDismiss === 'function' ? props.onDismiss : undefined

      const toggle = async () => {
        if (pending || !enabled || !ready) return
        setPending(true)
        try {
          const response = await fetch(ARM_URL, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', 'x-dsh-power-idle': '1' },
            body: JSON.stringify({ armed: !armed }),
          })
          const body = await response.json().catch(() => null)
          if (!response.ok) throw new Error((body && body.error) || 'HTTP ' + response.status)
          if (body) setState(body)
          setError(null)
          if (dismiss) dismiss()
        } catch (cause) {
          setError(String((cause && cause.message) || cause))
        } finally {
          setPending(false)
        }
      }

      let label
      if (error) label = text.unreachable
      else if (!enabled) label = text.disabled
      else if (!ready) label = text.loading
      else if (pending) label = text.pending
      else if (armed) label = text.on
      else label = text.off

      let detail = ''
      if (state && armed) {
        detail = waiting > 0 ? text.detailWaiting : running > 0 || jobs > 0 ? text.detailRunning : text.detailIdle
        if (typeof state.idleSeconds === 'number' && running === 0 && jobs === 0) {
          detail = text.detailIdle + ' ' + state.idleSeconds + 's / ' + state.graceSeconds + 's'
        }
      }

      return h(
        React.Fragment,
        null,
        h('style', { key: 'css' }, ROW_CSS),
        h(
          'div',
          { key: 'wrap', className: 'dshPowerIdleWrap' },
          h(
            'button',
            {
              type: 'button',
              role: 'menuitem',
              className: 'dshPowerIdleRow',
              'data-armed': armed ? 'yes' : 'no',
              'data-power-idle': armed ? 'armed' : 'idle',
              'aria-label': label + (detail ? ' — ' + detail : ''),
              title: label + (detail ? ' — ' + detail : ''),
              disabled: pending || !enabled || !ready,
              onClick: toggle,
            },
            h('span', { key: 'icon', className: 'dshPowerIdleIcon', 'aria-hidden': 'true' }, h(MoonGlyph, null)),
            h('span', { key: 'label', className: 'dshPowerIdleLabel' }, label),
            armed ? h('span', { key: 'check', className: 'dshPowerIdleCheck' }, h(CheckGlyph, null)) : null,
          ),
        ),
      )
    }

    /** LocaleSnapshot carries the active id as `active`; read it on every render. */
    function pickText(active) {
      return String(active || '').toLowerCase().indexOf('zh') === 0 ? TEXT.zh : TEXT.en
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const textNow = () => {
          let active = ''
          try {
            const snapshot = ctx.locale.getLocale()
            active = snapshot && snapshot.active ? snapshot.active : ''
          } catch {
            active = ''
          }
          if (!active) {
            try {
              active = document.documentElement.lang || navigator.language || ''
            } catch {
              active = ''
            }
          }
          return pickText(active)
        }
        // One row in the sidebar panel list's More menu.
        ctx.slots.inject('sidebar.panellist.actions', () =>
          ctx.slots.register(
            {
              name: 'sidebar.panellist.actions',
              id: 'power-idle',
              order: 100,
              label: () => textNow().off,
            },
            (props) => h(PowerIdleRow, { ...props, textNow }),
          ),
        )
      },
    }
  },
})
