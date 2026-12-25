/**
 * Idle power saver — client half.
 *
 * Two rows live in the sidebar panel list's More menu:
 * - "Sleep after work, once" arms the existing one-chance idle sleep.
 * - "Schedule auto-sleep…" opens a frame-wide countdown dialog.
 *
 * The dialog is registered in the root `shell.overlay` slot and opened through
 * a tiny module-local store; no other plugin's DOM is read or changed.
 */

window.__ModuleLoader__.load({
  id: 'dsh-power-idle',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const STATUS_URL = new URL('/dsh-power-idle/status', document.baseURI).pathname
    const ARM_URL = new URL('/dsh-power-idle/arm', document.baseURI).pathname
    const TIMER_URL = new URL('/dsh-power-idle/timer', document.baseURI).pathname
    const MAX_MINUTES = 10080
    const FOCUSABLE =
      'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],[tabindex]:not([tabindex="-1"])'
    const PRESETS = [
      { minutes: 15, zh: '15 分钟', en: '15 min' },
      { minutes: 30, zh: '30 分钟', en: '30 min' },
      { minutes: 60, zh: '1 小时', en: '1 hour' },
      { minutes: 120, zh: '2 小时', en: '2 hours' },
    ]

    const TEXT = {
      en: {
        zh: false,
        off: 'Sleep after work, once',
        on: 'Armed once: sleeps when idle — click to cancel',
        disabled: 'Sleep after work is switched off in its config',
        loading: 'Sleep after work…',
        unreachable: 'Sleep after work is not reachable',
        pending: 'Switching…',
        detailWaiting: 'Waiting for a human',
        detailIdle: 'idle',
        detailRunning: 'running',
        armBlockedByTimer: 'Sleep after work (timer on)',
        timerOff: 'Schedule auto-sleep…',
        timerDueRow: 'Schedule auto-sleep (due — waiting)',
        timerLeftRow: 'Schedule auto-sleep ({time} left)',
        timerTitle: 'Schedule auto-sleep',
        close: 'Close',
        cancel: 'Cancel',
        retry: 'Try again',
        timerIntro:
          'When the countdown ends, DSH waits until no session or background job is running, the keyboard and mouse are idle, and the quiet grace period has passed, then runs the configured action once. It keeps waiting until every condition is met.',
        timerActiveLabel: 'Current countdown',
        timerDueGeneric: 'Time reached — waiting for every sleep condition to be met.',
        timerDueBusy: 'Time reached — DSH work or a background job is still running; waiting for it to finish.',
        timerDueGrace: 'Time reached — waiting for the quiet grace period to end.',
        timerDueUserActive: 'Time reached — keyboard or mouse activity continues; waiting for the machine to settle.',
        timerDueHibernationOff: 'Time reached, but hibernation is off in Windows; it will continue once enabled.',
        timerDueInvalidAction: 'Time reached, but the configured action cannot run; check the action setting.',
        timerDueDryRun: 'Dry run: the deadline was reached and recorded, but no power action will run.',
        timerDueNoActivity: 'Time reached — waiting for a session to run in DSH first.',
        timerDuration: 'Countdown length',
        timerUnit: 'minutes',
        timerInvalid: 'Enter a whole number from 1 to 10,080.',
        timerHint: 'Whole minutes from 1 to 10,080.',
        timerStart: 'Start countdown',
        timerUpdate: 'Update and restart',
        timerEdit: 'Change time',
        timerCancel: 'Cancel countdown',
        timerBack: 'Back to countdown',
        timerEditNote: 'Saving restarts the countdown from now.',
        timerStarting: 'Starting…',
        timerCancelling: 'Cancelling…',
        timerLoading: 'Reading countdown…',
        timerStartedAnnounce: 'Countdown started: {time}.',
        timerCancelledAnnounce: 'Countdown cancelled.',
        timerStartFailed: 'Could not start the countdown: ',
        timerCancelFailed: 'Could not cancel the countdown: ',
        timerTimeout:
          'The request timed out before the plugin replied; close and reopen this dialog to check whether the countdown is active.',
        timerArmNotice: 'Starting a countdown replaces the active "Sleep after work" guard.',
        presetsAria: 'Common countdown lengths',
      },
      zh: {
        zh: true,
        off: '下班自动休眠（一次性）',
        on: '值守中：空闲后自动休眠（点一下取消）',
        disabled: '自动休眠插件已按配置关闭',
        loading: '下班自动休眠…',
        unreachable: '连不上自动休眠插件',
        pending: '正在切换…',
        detailWaiting: '有会话在等你',
        detailIdle: '已空闲',
        detailRunning: '在跑',
        armBlockedByTimer: '下班自动休眠（定时中）',
        timerOff: '定时自动休眠…',
        timerDueRow: '定时自动休眠（已到点，等待中）',
        timerLeftRow: '定时自动休眠（剩 {time}）',
        timerTitle: '定时自动休眠',
        close: '关闭',
        cancel: '取消',
        retry: '重试',
        timerIntro:
          '到点后，会等 DSH 没有在跑的任务、键鼠空闲并且宽限期结束，再执行配置的动作。条件没满足就一直等，只执行一次。',
        timerActiveLabel: '当前倒计时',
        timerDueGeneric: '已到点，正在等休眠条件全部满足。',
        timerDueBusy: '已到点，还有 DSH 任务或后台任务在跑，等它们干完再执行。',
        timerDueGrace: '已到点，正在等宽限期结束。',
        timerDueUserActive: '已到点，键鼠还在动，等情况安静下来再执行。',
        timerDueHibernationOff: '已到点，但 Windows 没开启休眠；开启后才会继续。',
        timerDueInvalidAction: '已到点，但当前的 action 配置不能执行电源动作；改好配置后再试。',
        timerDueDryRun: '演练模式：到点后只记录，不会真的执行电源动作。',
        timerDueNoActivity: '已到点，正在等 DSH 中有会话运行过后再执行。',
        timerDuration: '倒计时时长',
        timerUnit: '分钟',
        timerInvalid: '请输入 1～10080 之间的整数分钟。',
        timerHint: '可填 1～10080 之间的整数分钟。',
        timerStart: '开始倒计时',
        timerUpdate: '更新并重新计时',
        timerEdit: '修改时间',
        timerCancel: '取消倒计时',
        timerBack: '返回倒计时',
        timerEditNote: '保存后会从现在重新计时。',
        timerStarting: '正在开始…',
        timerCancelling: '正在取消…',
        timerLoading: '正在读取倒计时…',
        timerStartedAnnounce: '倒计时已开始：{time}。',
        timerCancelledAnnounce: '倒计时已取消。',
        timerStartFailed: '设置失败：',
        timerCancelFailed: '取消失败：',
        timerTimeout: '请求超时，没收到插件回应；请关闭后重新打开弹窗，看看倒计时是否已经生效。',
        timerArmNotice: '开始倒计时会替换当前正在生效的「下班自动休眠」值守。',
        presetsAria: '常用时长',
      },
    }

    /** Module-local open state shared by the menu row and the root overlay. */
    const timerDialog = { open: false, listeners: new Set() }

    function setTimerDialogOpen(next) {
      const open = Boolean(next)
      if (timerDialog.open === open) return
      timerDialog.open = open
      for (const listener of [...timerDialog.listeners]) listener()
    }

    function useTimerDialogOpen() {
      const [open, setOpen] = React.useState(timerDialog.open)
      React.useEffect(() => {
        const sync = () => setOpen(timerDialog.open)
        timerDialog.listeners.add(sync)
        sync()
        return () => timerDialog.listeners.delete(sync)
      }, [])
      return open
    }

    async function readJson(response) {
      const body = await response.json().catch(() => null)
      if (!response.ok) throw new Error((body && body.error) || 'HTTP ' + response.status)
      return body
    }

    function loadStatus() {
      return fetch(STATUS_URL, { cache: 'no-store', credentials: 'same-origin' }).then(readJson)
    }

    function postJson(path, body) {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 15000)
      return fetch(path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'x-dsh-power-idle': '1' },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
        .then(readJson)
        .finally(() => clearTimeout(timeout))
    }

    function messageOf(cause) {
      return String((cause && cause.message) || cause)
    }

    function friendlyTimerError(raw, text) {
      if (/abort|timeout/i.test(String(raw))) return text.timerTimeout
      if (raw === 'disabled') return text.disabled
      if (raw === 'seconds-out-of-range') return text.timerInvalid
      return raw
    }

    function formatDuration(totalSeconds, zh) {
      const total = Math.max(0, Math.ceil(totalSeconds))
      const hours = Math.floor(total / 3600)
      const minutes = Math.floor((total % 3600) / 60)
      const seconds = total % 60
      if (zh) {
        if (hours > 0) return minutes > 0 ? `${hours} 小时 ${minutes} 分钟` : `${hours} 小时`
        if (minutes > 0) return `${minutes} 分 ${seconds} 秒`
        return `${seconds} 秒`
      }
      if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`
      if (minutes > 0) return `${minutes}m ${seconds}s`
      return `${seconds}s`
    }

    function formatShortRemaining(seconds, zh) {
      const total = Math.max(1, Math.ceil(seconds))
      if (total >= 3600) {
        let hours = Math.floor(total / 3600)
        let minutes = Math.ceil((total % 3600) / 60)
        if (minutes === 60) {
          hours += 1
          minutes = 0
        }
        if (zh) return minutes > 0 ? `${hours} 小时 ${minutes} 分钟` : `${hours} 小时`
        return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`
      }
      const minutes = Math.max(1, Math.ceil(total / 60))
      return zh ? `${minutes} 分钟` : `${minutes} min`
    }

    function timerRowLabel(text, timer) {
      if (!timer) return text.timerOff
      const remaining = Math.ceil((Date.parse(timer.dueAt) - Date.now()) / 1000)
      if (timer.due || remaining <= 0) return text.timerDueRow
      return text.timerLeftRow.replace('{time}', formatShortRemaining(remaining, text.zh))
    }

    /** The countdown can be due while a protection still blocks it; name the real blocker. */
    function dueStatusText(text, snapshot) {
      if (!snapshot) return text.timerDueGeneric
      const reason = String(snapshot.reason || '')
      const running = Array.isArray(snapshot.runningSessions) ? snapshot.runningSessions.length : 0
      const jobs = Array.isArray(snapshot.busyJobs) ? snapshot.busyJobs.length : 0
      if (running > 0 || jobs > 0) return text.timerDueBusy
      if (reason.indexOf('hibernation is turned off') >= 0) return text.timerDueHibernationOff
      if (reason.indexOf('is not a power action') >= 0) return text.timerDueInvalidAction
      if (reason.indexOf('no session has run') >= 0) return text.timerDueNoActivity
      if (reason.indexOf('deferred: user is active') >= 0) return text.timerDueUserActive
      if (reason.indexOf('dry run:') >= 0) return text.timerDueDryRun
      if (reason.indexOf('grace period') >= 0 || reason.indexOf('waiting out') >= 0) return text.timerDueGrace
      return text.timerDueGeneric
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
      '.dshPowerIdleRow[data-armed="yes"] .dshPowerIdleIcon,',
      '.dshPowerIdleRow[data-power-idle-timer="counting"] .dshPowerIdleIcon,',
      '.dshPowerIdleRow[data-power-idle-timer="due"] .dshPowerIdleIcon{color:var(--dsw-alias-brand-primary)}',
      '.dshPowerIdleLabel{text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0;overflow:hidden}',
      '.dshPowerIdleCheck{color:var(--dsw-alias-brand-primary);flex:none}',
    ].join('')

    /** Modal geometry follows the host's Modal.module.css; controls use theme tokens. */
    const TIMER_CSS = [
      '.dshPowerIdleOverlay{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:24px;pointer-events:auto}',
      '.dshPowerIdleMask{position:absolute;inset:0;background:var(--dsw-alias-bg-mask-1,rgba(0,0,0,.32));backdrop-filter:var(--dsw-mask-blur,blur(8px))}',
      '.dshPowerIdleDialog{position:relative;z-index:1;box-sizing:border-box;width:min(420px,100%);max-height:100%;overflow:auto;border-radius:var(--dsw-radius-panel,16px);background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-overlay,#fff));color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-prominent,0 16px 48px rgba(0,0,0,.24));font-size:14px;line-height:22px}',
      '.dshPowerIdleDialog:focus{outline:none}',
      '.dshPowerIdleTimerHeader{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:22px 24px 8px}',
      '.dshPowerIdleTimerTitle{margin:0;font-size:16px;line-height:24px;font-weight:500;color:var(--dsw-alias-label-primary)}',
      '.dshPowerIdleTimerClose{flex:none;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:none;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}',
      '@media (hover:hover){.dshPowerIdleTimerClose:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14))}}',
      '.dshPowerIdleTimerClose:focus-visible,.dshPowerIdleTimerPrimary:focus-visible,.dshPowerIdleTimerGhost:focus-visible,.dshPowerIdleTimerDanger:focus-visible,.dshPowerIdleTimerPreset:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.dshPowerIdleTimerBody{display:flex;flex-direction:column;gap:16px;padding:0 24px 24px}',
      '.dshPowerIdleTimerIntro{margin:0;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px}',
      '.dshPowerIdleTimerNotice{margin:0;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.18));border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-overlay,#fff));color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
      '.dshPowerIdleTimerMessage{margin:0;color:var(--dsw-alias-label-secondary);font-size:14px;line-height:22px}',
      '.dshPowerIdleTimerActive{display:flex;flex-direction:column;gap:4px;padding:16px;border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.18));border-radius:var(--dsw-radius-md,10px);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-overlay,#fff))}',
      '.dshPowerIdleTimerActiveLabel{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
      '.dshPowerIdleTimerRemaining{font-size:28px;line-height:36px;font-weight:600;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary)}',
      '.dshPowerIdleTimerDue{font-size:15px;line-height:24px;font-weight:500;color:var(--dsw-alias-state-warn-primary,var(--dsw-alias-label-primary))}',
      '.dshPowerIdleTimerForm{display:flex;flex-direction:column;gap:12px}',
      '.dshPowerIdleTimerLabel{font-size:13px;line-height:20px;font-weight:500;color:var(--dsw-alias-label-primary)}',
      '.dshPowerIdleTimerField{display:flex;align-items:center;gap:8px;height:38px;padding:0 12px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2,var(--dsw-alias-border-l1,rgba(127,127,127,.3)));border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-overlay,#fff))}',
      '.dshPowerIdleTimerField:focus-within{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 1px var(--dsw-alias-brand-primary)}',
      '.dshPowerIdleTimerFieldInvalid{border-color:var(--dsw-alias-state-error-primary,var(--dsw-alias-border-l2,rgba(127,127,127,.3)))}',
      '.dshPowerIdleTimerFieldInvalid:focus-within{border-color:var(--dsw-alias-state-error-primary,#c33);box-shadow:0 0 0 1px var(--dsw-alias-state-error-primary,#c33)}',
      '.dshPowerIdleTimerInput{flex:1;min-width:0;width:100%;border:none;outline:none;background:transparent;font:inherit;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary)}',
      '.dshPowerIdleTimerUnit{flex:none;color:var(--dsw-alias-label-secondary);font-size:13px;white-space:nowrap}',
      '.dshPowerIdleTimerPresets{display:flex;flex-wrap:wrap;gap:6px}',
      '.dshPowerIdleTimerPreset{height:28px;padding:0 10px;border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.18));border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;cursor:pointer}',
      '@media (hover:hover){.dshPowerIdleTimerPreset:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14))}}',
      '.dshPowerIdleTimerPreset[aria-pressed="true"]{border-color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent);color:var(--dsw-alias-label-primary)}',
      '.dshPowerIdleTimerError{margin:0;color:var(--dsw-alias-state-error-primary,#c33);font-size:12px;line-height:18px}',
      '.dshPowerIdleTimerHint{margin:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
      '.dshPowerIdleTimerFooter{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:8px;margin-top:4px}',
      '.dshPowerIdleTimerSpacer{flex:1}',
      '.dshPowerIdleTimerPrimary,.dshPowerIdleTimerGhost,.dshPowerIdleTimerDanger{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:36px;padding:0 14px;border:none;border-radius:var(--dsw-radius-md,8px);font:inherit;font-size:14px;line-height:22px;cursor:pointer}',
      '.dshPowerIdleTimerPrimary{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));color:var(--dsw-alias-label-primary-foreground,#fff)}',
      '@media (hover:hover){.dshPowerIdleTimerPrimary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary))}.dshPowerIdleTimerGhost:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14))}.dshPowerIdleTimerDanger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14))}}',
      '.dshPowerIdleTimerGhost{background:transparent;color:var(--dsw-alias-label-primary)}',
      '.dshPowerIdleTimerDanger{background:transparent;color:var(--dsw-alias-state-error-primary,#c33)}',
      '.dshPowerIdleTimerPrimary:disabled,.dshPowerIdleTimerGhost:disabled,.dshPowerIdleTimerDanger:disabled,.dshPowerIdleTimerPreset:disabled,.dshPowerIdleTimerClose:disabled{opacity:.4;cursor:not-allowed}',
      '.dshPowerIdleSrOnly{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}',
      '@media (max-width:480px){.dshPowerIdleOverlay{padding:16px}.dshPowerIdleTimerHeader{padding:18px 20px 6px}.dshPowerIdleTimerBody{padding:0 20px 20px}}',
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

    function ClockGlyph() {
      return h(
        'svg',
        { width: 14, height: 14, viewBox: '0 0 16 16', 'aria-hidden': true, style: { display: 'block' }, fill: 'none' },
        h('circle', { cx: 8, cy: 8, r: 5.7, stroke: 'currentColor', strokeWidth: 1.3 }),
        h('path', { d: 'M8 4.6v3.6l2.3 1.4', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }),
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

    function CloseGlyph() {
      return h(
        'svg',
        { width: 14, height: 14, viewBox: '0 0 14 14', 'aria-hidden': true, fill: 'none', style: { display: 'block' } },
        h('path', { d: 'M3 3l8 8M11 3L3 11', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
      )
    }

    function PowerIdleRow(props) {
      const text = props.textNow()
      const [state, setState] = React.useState(null)
      const [pending, setPending] = React.useState(false)
      const [error, setError] = React.useState(null)

      React.useEffect(() => {
        let alive = true
        loadStatus()
          .then((body) => {
            if (!alive) return
            setState(body)
            setError(null)
          })
          .catch((cause) => {
            if (alive) setError(messageOf(cause))
          })
        return () => {
          alive = false
        }
      }, [])

      const armed = Boolean(state && state.armed)
      const timerActive = Boolean(state && state.timer)
      const enabled = !state || state.enabled !== false
      const ready = state !== null || error !== null
      const waiting = state && Array.isArray(state.waitingSessions) ? state.waitingSessions.length : 0
      const running = state && Array.isArray(state.runningSessions) ? state.runningSessions.length : 0
      const jobs = state && Array.isArray(state.busyJobs) ? state.busyJobs.length : 0

      const dismiss = typeof props.onDismiss === 'function' ? props.onDismiss : undefined

      const toggle = async () => {
        if (pending || !enabled || !ready || timerActive) return
        setPending(true)
        try {
          const body = await postJson(ARM_URL, { armed: !armed })
          if (body) setState(body)
          setError(null)
          if (dismiss) dismiss()
        } catch (cause) {
          setError(messageOf(cause))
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
      else if (timerActive) label = text.armBlockedByTimer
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
              disabled: pending || !enabled || !ready || timerActive,
              onClick: toggle,
            },
            h('span', { key: 'icon', className: 'dshPowerIdleIcon', 'aria-hidden': 'true' }, h(MoonGlyph, null)),
            h('span', { key: 'label', className: 'dshPowerIdleLabel' }, label),
            armed ? h('span', { key: 'check', className: 'dshPowerIdleCheck' }, h(CheckGlyph, null)) : null,
          ),
        ),
      )
    }

    function TimerRow(props) {
      const text = props.textNow()
      const [state, setState] = React.useState(null)
      const [error, setError] = React.useState(null)

      React.useEffect(() => {
        let alive = true
        loadStatus()
          .then((body) => {
            if (!alive) return
            setState(body)
            setError(null)
          })
          .catch((cause) => {
            if (alive) setError(messageOf(cause))
          })
        return () => {
          alive = false
        }
      }, [])

      const enabled = !state || state.enabled !== false
      const ready = state !== null || error !== null
      const timer = state && state.timer ? state.timer : null
      let label
      if (error) label = text.unreachable
      else if (!enabled) label = text.disabled
      else if (!ready) label = text.timerOff
      else label = timerRowLabel(text, timer)

      const open = () => {
        if (!ready || !enabled) return
        const dismiss = typeof props.onDismiss === 'function' ? props.onDismiss : undefined
        if (dismiss) dismiss()
        setTimerDialogOpen(true)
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
              'aria-haspopup': 'dialog',
              className: 'dshPowerIdleRow',
              'data-power-idle-timer': timer ? (timer.due ? 'due' : 'counting') : 'off',
              'aria-label': label,
              title: label,
              disabled: !ready || !enabled,
              onClick: open,
            },
            h('span', { key: 'icon', className: 'dshPowerIdleIcon', 'aria-hidden': 'true' }, h(ClockGlyph, null)),
            h('span', { key: 'label', className: 'dshPowerIdleLabel' }, label),
            timer ? h('span', { key: 'check', className: 'dshPowerIdleCheck' }, h(CheckGlyph, null)) : null,
          ),
        ),
      )
    }

    function TimerDialog(props) {
      const open = useTimerDialogOpen()
      const text = props.textNow()
      const [view, setView] = React.useState('loading')
      const [snapshot, setSnapshot] = React.useState(null)
      const [minutes, setMinutes] = React.useState('30')
      const [pending, setPending] = React.useState(false)
      const [error, setError] = React.useState(null)
      const [loadError, setLoadError] = React.useState(null)
      const [reloadKey, setReloadKey] = React.useState(0)
      const [nowMs, setNowMs] = React.useState(Date.now())
      const [announcement, setAnnouncement] = React.useState('')
      const dialogRef = React.useRef(null)
      const previousFocusRef = React.useRef(null)

      const closeDialog = () => {
        // Do not let a quick Escape hide an in-flight start or cancel request.
        if (pending) return
        setTimerDialogOpen(false)
      }

      React.useEffect(() => {
        if (!open) return undefined
        let alive = true
        setView('loading')
        setError(null)
        setLoadError(null)
        setAnnouncement('')
        loadStatus()
          .then((body) => {
            if (!alive) return
            setSnapshot(body)
            setNowMs(Date.now())
            if (body.enabled === false) {
              setView('disabled')
            } else if (body.timer) {
              setMinutes(String(Math.max(1, Math.round(body.timer.durationSeconds / 60))))
              setView('active')
            } else {
              setMinutes('30')
              setView('form')
            }
          })
          .catch((cause) => {
            if (!alive) return
            setLoadError(messageOf(cause))
            setView('error')
          })
        return () => {
          alive = false
        }
      }, [open, reloadKey])

      React.useEffect(() => {
        if (!open) return undefined
        setNowMs(Date.now())
        const id = setInterval(() => setNowMs(Date.now()), 1000)
        return () => clearInterval(id)
      }, [open])

      React.useEffect(() => {
        if (!open) return undefined
        previousFocusRef.current = document.activeElement
        const dialog = dialogRef.current
        if (dialog) {
          try {
            dialog.focus({ preventScroll: true })
          } catch {
            dialog.focus()
          }
        }
        return () => {
          const previous = previousFocusRef.current
          if (previous && previous.isConnected && typeof previous.focus === 'function') {
            try {
              previous.focus({ preventScroll: true })
            } catch {
              // The menu row that opened the dialog is usually gone by now.
            }
          }
        }
      }, [open])

      React.useEffect(() => {
        if (!open || view === 'loading') return
        const dialog = dialogRef.current
        if (!dialog) return
        const current = document.activeElement
        if (current && current !== dialog && dialog.contains(current)) return
        const target = dialog.querySelector('[data-dsh-power-idle-autofocus]') || dialog.querySelector(FOCUSABLE) || dialog
        try {
          target.focus({ preventScroll: true })
        } catch {
          // Focus is a progressive enhancement; the dialog still works.
        }
      }, [open, view])

      if (!open) return null

      const activeTimer = snapshot && snapshot.timer ? snapshot.timer : null
      const remaining = activeTimer ? Math.max(0, Math.ceil((Date.parse(activeTimer.dueAt) - nowMs) / 1000)) : 0
      const due = Boolean(activeTimer && (activeTimer.due || remaining <= 0))
      const minutesNumber = Number(minutes)
      const validMinutes = Number.isInteger(minutesNumber) && minutesNumber >= 1 && minutesNumber <= MAX_MINUTES
      const formError = !validMinutes ? text.timerInvalid : error
      const helperText = formError || text.timerHint
      const dueMessage = due ? dueStatusText(text, snapshot) : ''

      const startTimer = async (event) => {
        if (event && typeof event.preventDefault === 'function') event.preventDefault()
        if (pending || !validMinutes) return
        setPending(true)
        setError(null)
        setAnnouncement('')
        try {
          const body = await postJson(TIMER_URL, { seconds: minutesNumber * 60 })
          setSnapshot(body)
          setNowMs(Date.now())
          setView('active')
          setError(null)
          setAnnouncement(text.timerStartedAnnounce.replace('{time}', formatDuration(minutesNumber * 60, text.zh)))
        } catch (cause) {
          setError(text.timerStartFailed + friendlyTimerError(messageOf(cause), text))
        } finally {
          setPending(false)
        }
      }

      const cancelTimer = async () => {
        if (pending) return
        setPending(true)
        setError(null)
        setAnnouncement('')
        try {
          const body = await postJson(TIMER_URL, { seconds: null })
          setSnapshot(body)
          setMinutes('30')
          setView('form')
          setError(null)
          setAnnouncement(text.timerCancelledAnnounce)
        } catch (cause) {
          setError(text.timerCancelFailed + friendlyTimerError(messageOf(cause), text))
        } finally {
          setPending(false)
        }
      }

      const editTimer = () => {
        if (activeTimer) {
          setMinutes(String(Math.min(MAX_MINUTES, Math.max(1, Math.ceil(remaining / 60)))))
        }
        setError(null)
        setView('form')
      }

      const backToCountdown = () => {
        setError(null)
        setView('active')
      }

      const onKeyDown = (event) => {
        if (event.key === 'Escape' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
          if (event.defaultPrevented) return
          event.preventDefault()
          event.stopPropagation()
          closeDialog()
          return
        }
        if (event.key !== 'Tab') return
        const dialog = dialogRef.current
        if (!dialog) return
        const items = [...dialog.querySelectorAll(FOCUSABLE)]
        if (items.length === 0) {
          event.preventDefault()
          dialog.focus()
          return
        }
        const first = items[0]
        const last = items[items.length - 1]
        const active = document.activeElement
        if (event.shiftKey && (active === first || active === dialog)) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && active === last) {
          event.preventDefault()
          first.focus()
        }
      }

      let body
      if (view === 'loading') {
        body = h('p', { className: 'dshPowerIdleTimerMessage', role: 'status' }, text.timerLoading)
      } else if (view === 'error') {
        body = h(
          React.Fragment,
          null,
          h('p', { className: 'dshPowerIdleTimerError', role: 'alert' }, text.unreachable + ' (' + loadError + ')'),
          h(
            'div',
            { className: 'dshPowerIdleTimerFooter' },
            h(
              'button',
              {
                type: 'button',
                className: 'dshPowerIdleTimerPrimary',
                'data-dsh-power-idle-autofocus': '',
                onClick: () => setReloadKey((value) => value + 1),
              },
              text.retry,
            ),
            h('button', { type: 'button', className: 'dshPowerIdleTimerGhost', onClick: closeDialog }, text.close),
          ),
        )
      } else if (view === 'disabled') {
        body = h(
          React.Fragment,
          null,
          h('p', { className: 'dshPowerIdleTimerMessage' }, text.disabled),
          h(
            'div',
            { className: 'dshPowerIdleTimerFooter' },
            h(
              'button',
              {
                type: 'button',
                className: 'dshPowerIdleTimerPrimary',
                'data-dsh-power-idle-autofocus': '',
                onClick: closeDialog,
              },
              text.close,
            ),
          ),
        )
      } else if (view === 'active' && activeTimer) {
        body = h(
          React.Fragment,
          null,
          h(
            'div',
            { className: 'dshPowerIdleTimerActive', 'data-timer-state': due ? 'due' : 'counting' },
            h('div', { className: 'dshPowerIdleTimerActiveLabel' }, text.timerActiveLabel),
            due
              ? h('div', { className: 'dshPowerIdleTimerDue', role: 'status' }, dueMessage)
              : h('div', { className: 'dshPowerIdleTimerRemaining' }, formatDuration(remaining, text.zh)),
          ),
          error ? h('p', { className: 'dshPowerIdleTimerError', role: 'alert' }, error) : null,
          h(
            'div',
            { className: 'dshPowerIdleTimerFooter' },
            h(
              'button',
              {
                type: 'button',
                className: 'dshPowerIdleTimerDanger',
                disabled: pending,
                onClick: cancelTimer,
              },
              pending ? text.timerCancelling : text.timerCancel,
            ),
            h('span', { className: 'dshPowerIdleTimerSpacer', 'aria-hidden': 'true' }),
            h(
              'button',
              { type: 'button', className: 'dshPowerIdleTimerGhost', disabled: pending, onClick: editTimer },
              text.timerEdit,
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dshPowerIdleTimerPrimary',
                'data-dsh-power-idle-autofocus': '',
                disabled: pending,
                onClick: closeDialog,
              },
              text.close,
            ),
          ),
        )
      } else {
        body = h(
          'form',
          { className: 'dshPowerIdleTimerForm', onSubmit: startTimer, noValidate: true },
          snapshot && snapshot.armed
            ? h('p', { className: 'dshPowerIdleTimerNotice' }, text.timerArmNotice)
            : null,
          h('label', { className: 'dshPowerIdleTimerLabel', htmlFor: 'dsh-power-idle-timer-minutes' }, text.timerDuration),
          h(
            'div',
            { className: 'dshPowerIdleTimerField' + (validMinutes ? '' : ' dshPowerIdleTimerFieldInvalid') },
            h('input', {
              id: 'dsh-power-idle-timer-minutes',
              className: 'dshPowerIdleTimerInput',
              type: 'number',
              min: 1,
              max: MAX_MINUTES,
              step: 1,
              inputMode: 'numeric',
              value: minutes,
              disabled: pending,
              'aria-invalid': validMinutes ? undefined : 'true',
              'aria-describedby': 'dsh-power-idle-timer-help',
              'data-dsh-power-idle-autofocus': '',
              onChange: (event) => setMinutes(event.target.value),
            }),
            h('span', { className: 'dshPowerIdleTimerUnit' }, text.timerUnit),
          ),
          h(
            'div',
            { className: 'dshPowerIdleTimerPresets', role: 'group', 'aria-label': text.presetsAria },
            ...PRESETS.map((preset) =>
              h(
                'button',
                {
                  key: preset.minutes,
                  type: 'button',
                  className: 'dshPowerIdleTimerPreset',
                  'aria-pressed': validMinutes && minutesNumber === preset.minutes,
                  disabled: pending,
                  onClick: () => setMinutes(String(preset.minutes)),
                },
                text.zh ? preset.zh : preset.en,
              ),
            ),
          ),
          activeTimer ? h('p', { className: 'dshPowerIdleTimerHint' }, text.timerEditNote) : null,
          h(
            'p',
            {
              id: 'dsh-power-idle-timer-help',
              className: formError ? 'dshPowerIdleTimerError' : 'dshPowerIdleTimerHint',
              role: formError ? 'alert' : undefined,
            },
            helperText,
          ),
          h(
            'div',
            { className: 'dshPowerIdleTimerFooter' },
            h(
              'button',
              {
                type: 'button',
                className: 'dshPowerIdleTimerGhost',
                disabled: pending,
                onClick: activeTimer ? backToCountdown : closeDialog,
              },
              activeTimer ? text.timerBack : text.cancel,
            ),
            h(
              'button',
              { type: 'submit', className: 'dshPowerIdleTimerPrimary', disabled: pending || !validMinutes },
              pending ? text.timerStarting : activeTimer ? text.timerUpdate : text.timerStart,
            ),
          ),
        )
      }

      return h(
        'div',
        { className: 'dshPowerIdleOverlay', role: 'presentation', onKeyDown },
        h('div', { className: 'dshPowerIdleMask', 'aria-hidden': 'true', onClick: closeDialog }),
        h(
          'div',
          {
            ref: dialogRef,
            tabIndex: -1,
            className: 'dshPowerIdleDialog',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'dsh-power-idle-timer-title',
          },
          h('style', null, TIMER_CSS),
          h(
            'div',
            { className: 'dshPowerIdleTimerHeader' },
            h('h2', { id: 'dsh-power-idle-timer-title', className: 'dshPowerIdleTimerTitle' }, text.timerTitle),
            h(
              'button',
              {
                type: 'button',
                className: 'dshPowerIdleTimerClose',
                'aria-label': text.close,
                disabled: pending,
                onClick: closeDialog,
              },
              h(CloseGlyph, null),
            ),
          ),
          h(
            'span',
            { className: 'dshPowerIdleSrOnly', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' },
            announcement,
          ),
          h(
            'div',
            { className: 'dshPowerIdleTimerBody' },
            h('p', { className: 'dshPowerIdleTimerIntro' }, text.timerIntro),
            body,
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
        // Its countdown sibling opens the dialog below.
        ctx.slots.inject('sidebar.panellist.actions', () =>
          ctx.slots.register(
            {
              name: 'sidebar.panellist.actions',
              id: 'power-idle-timer',
              order: 110,
              label: () => textNow().timerOff,
            },
            (props) => h(TimerRow, { ...props, textNow }),
          ),
        )
        // The root overlay stays mounted; it renders nothing until its row opens it.
        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register(
            {
              name: 'shell.overlay',
              id: 'power-idle-timer-dialog',
              order: 1000,
              label: () => textNow().timerTitle,
            },
            (props) => h(TimerDialog, { ...props, textNow }),
          ),
        )
      },
    }
  },
})
