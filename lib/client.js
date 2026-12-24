/**
 * dsh-sticker 浏览器半边（2026-12-19 加；22:5x 补完：放图进来 / 删除撤回 / 排序）
 *
 * 1) 在 conversation.input.right 槽挂一个「表情包库」按钮；配合标准控件摊平成
 *    flex 子项的 CSS（order:99），它排在发送键右边。
 * 2) 点开面板：
 *    - GET /dsh-sticker/list 列出 表情包库目录 里的图（按库配置排序），缩略图走 api/file?path=…，
 *      失败退回 /dsh-sticker/img?path=…；
 *    - 单击一张 → 把表情包作为真图缩略图放进输入框草稿（DSH 原生待发送附件，文本框里不再出现 markdown 源码），不提交，接着打字一起发；
 *      连续点同一张（双击，320ms 内）→ 立刻只发这一张表情包（不动草稿里原来的字和已有附件，发完放回）；
 *    - 加图：面板里「＋ 放图进来」选文件 / 把图拖进面板 / 复制图片后在面板里 Ctrl+V 粘贴
 *      （都 POST /dsh-sticker/add 落到 表情包库目录\ 根目录；他直接往那个文件夹扔也行，↻ 刷新就能看到）；
 *    - 删图：每张右上角 ✕ → POST /dsh-sticker/delete 挪进 表情包库目录\_已删\（软删），底部出现「撤销」→ POST /dsh-sticker/restore；
 *    - 排序：最新在前 / 最早在前 / 按名字 / 手动排（手动时按住图拖到别的位置）；POST /dsh-sticker/order 存 表情包库目录\库配置.json。
 * 3) 给用户消息注册一条 user-text 规则：正文里 `![…](<表情包库路径>/…png)` 这样的图行在气泡里画成真图。
 */
window.__ModuleLoader__.load({
  id: 'dsh-sticker',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    const React = require('react')
    let ReactDOM
    try {
      ReactDOM = require('react-dom')
    } catch {
      ReactDOM = undefined
    }
    const h = React.createElement

    const PLUGIN_ID = 'dsh-sticker'
    const API = '/dsh-sticker'
    const CSS_TAG = 'dsh-sticker/client.css'
    const 图后缀 = /\.(png|jpe?g|webp|gif)$/i
    const 排序项 = [
      ['newest', '最新在前'],
      ['oldest', '最早在前'],
      ['name', '按名字'],
      ['manual', '手动排'],
    ]

    const CSS = [
      /* 输入栏那排：让 standardControls 变成「不存在」，里面的控件直接排进 .trailing，
         于是按钮上的 order:99 生效，落在发送键右边。hidden 时不生效（跟原样式一致）。 */
      '[class*="_standardControls"]:not([hidden]){display:contents!important}',
      '.dshStk_btn{order:99;box-sizing:border-box;display:grid;place-items:center;width:32px;height:32px;padding:0;flex:none;border:none;border-radius:999px;cursor:pointer;color:var(--dsw-alias-label-primary,#e8e8ee);background:var(--dsw-specific-selector,rgba(130,130,150,.18));transition:background-color .12s ease,transform .12s ease}',
      '.dshStk_btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-solid,rgba(130,130,150,.32))}',
      '.dshStk_btn:active:not(:disabled){transform:scale(.94)}',
      '.dshStk_btn:disabled{opacity:.4;cursor:default}',
      '.dshStk_btn[aria-expanded="true"]{background:var(--dsw-alias-interactive-bg-active,rgba(130,130,150,.36));color:#ff9ebc}',
      '.dshStk_panel{position:fixed;z-index:2147483600;box-sizing:border-box;display:flex;flex-direction:column;width:452px;max-width:calc(100vw - 16px);max-height:min(68vh,540px);border:0.5px solid var(--dsw-alias-border-l2,rgba(255,255,255,.14));border-radius:16px;background:var(--dsw-specific-menu,#1b1d24);color:var(--dsw-alias-label-primary,#e8e8ee);box-shadow:var(--dsw-elevation-panel,0 12px 40px rgba(0,0,0,.45));overflow:hidden;outline:none}',
      '.dshStk_head{display:flex;align-items:center;gap:8px;padding:10px 12px 6px}',
      '.dshStk_title{font-size:14px;font-weight:600;line-height:20px}',
      '.dshStk_count{font-size:12px;color:var(--dsw-alias-label-tertiary,#9aa0aa);white-space:nowrap}',
      '.dshStk_sel{margin-left:auto;height:26px;max-width:104px;padding:0 6px;border:0.5px solid var(--dsw-alias-border-l2,rgba(255,255,255,.16));border-radius:8px;background:var(--dsw-specific-menu,#1b1d24);color:var(--dsw-alias-label-primary,#e8e8ee);font:inherit;font-size:12px;cursor:pointer;outline:none}',
      '.dshStk_tool{display:grid;place-items:center;flex:none;width:26px;height:26px;padding:0;border:none;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,#b8bdc7);cursor:pointer;font-size:13px;line-height:1}',
      '.dshStk_tool:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(130,130,150,.22));color:var(--dsw-alias-label-primary,#fff)}',
      '.dshStk_tools{display:flex;align-items:center;gap:8px;padding:0 12px 8px;flex-wrap:wrap}',
      '.dshStk_addbtn{height:28px;padding:0 10px;border:none;border-radius:8px;background:rgba(255,158,188,.16);color:#ffd1dc;font:inherit;font-size:12px;line-height:1;cursor:pointer;white-space:nowrap}',
      '.dshStk_addbtn:hover:not(:disabled){background:rgba(255,158,188,.28)}',
      '.dshStk_addbtn:disabled{opacity:.45;cursor:default}',
      '.dshStk_cats{display:flex;flex-wrap:wrap;gap:6px;padding:0 12px 8px}',
      '.dshStk_cat{height:24px;padding:0 9px;border:0.5px solid var(--dsw-alias-border-l2,rgba(255,255,255,.16));border-radius:999px;background:transparent;color:var(--dsw-alias-label-secondary,#b8bdc7);font:inherit;font-size:11px;line-height:1;cursor:pointer;white-space:nowrap}',
      '.dshStk_cat:hover{background:rgba(130,130,150,.2)}',
      '.dshStk_cat.on{border-color:#ff9ebc;color:#ffd1dc;background:rgba(255,158,188,.16)}',
      '.dshStk_pin{position:absolute;top:2px;left:2px;z-index:2;display:grid;place-items:center;width:18px;height:18px;padding:0;border:none;border-radius:999px;background:transparent;color:rgba(255,255,255,.92);line-height:0;cursor:pointer;opacity:.42;filter:drop-shadow(0 1px 1.5px rgba(0,0,0,.55));transition:opacity .12s ease,background-color .12s ease,color .12s ease}',
      '.dshStk_pin svg{display:block;width:14px;height:14px;pointer-events:none}',
      '.dshStk_cell:hover .dshStk_pin,.dshStk_cell:focus-within .dshStk_pin{opacity:.96;background:rgba(16,16,22,.46)}',
      '.dshStk_pin:hover{background:rgba(255,92,138,.86)!important;color:#fff;opacity:1}',
      '.dshStk_pin.on{opacity:1;background:rgba(20,15,22,.66);color:#ff9ebc;box-shadow:inset 0 0 0 1px rgba(255,158,188,.5)}',
      '.dshStk_pin.on:hover{background:#ff5c8a!important;color:#fff}',
      '.dshStk_cell.dshStk_pinned .dshStk_item{border-color:rgba(255,158,188,.85);box-shadow:0 0 0 1px rgba(255,158,188,.28)}',
      '.dshStk_ren{position:absolute;top:2px;left:23px;display:grid;place-items:center;width:20px;height:20px;padding:0;border:none;border-radius:999px;background:rgba(16,16,22,.72);color:#fff;font-size:11px;line-height:1;cursor:pointer;opacity:0;transition:opacity .12s ease,background-color .12s ease}',
      '.dshStk_cell:hover .dshStk_ren,.dshStk_cell:focus-within .dshStk_ren{opacity:1}',
      '.dshStk_ren:hover{background:#6b7cff}',
      '@media (hover:none){.dshStk_pin{opacity:.7}.dshStk_pin.on{opacity:1}.dshStk_ren{opacity:.85}}',
      '.dshStk_group{display:flex;align-items:center;gap:6px;margin:4px 2px 6px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary,#9aa0aa);user-select:none}',
      '.dshStk_grid + .dshStk_group{margin-top:10px}',
      '.dshStk_renameBar{display:flex;align-items:center;gap:6px;padding:0 12px 8px;flex-wrap:wrap;font-size:12px;color:var(--dsw-alias-label-secondary,#c8ccd4)}',
      '.dshStk_renameIn{flex:1 1 140px;min-width:0;height:28px;box-sizing:border-box;padding:0 8px;border:0.5px solid var(--dsw-alias-border-l2,rgba(255,255,255,.18));border-radius:8px;background:rgba(128,128,140,.12);color:var(--dsw-alias-label-primary,#e8e8ee);font:inherit;font-size:12px;outline:none}',
      '.dshStk_renameIn:focus{border-color:#ff9ebc}',
      '.dshStk_mini{height:26px;padding:0 9px;border:none;border-radius:8px;background:rgba(128,128,140,.18);color:var(--dsw-alias-label-primary,#e8e8ee);font:inherit;font-size:12px;cursor:pointer}',
      '.dshStk_mini:hover{background:rgba(128,128,140,.3)}',
      '.dshStk_hot{display:flex;flex-direction:column;gap:6px;padding:0 12px 8px;font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary,#c8ccd4)}',
      '.dshStk_hotlinks{display:flex;flex-wrap:wrap;gap:6px}',
      '.dshStk_hotlink{display:inline-flex;align-items:center;height:24px;padding:0 9px;border-radius:999px;background:rgba(255,158,188,.14);color:#ffd1dc;text-decoration:none;font-size:11px;white-space:nowrap}',
      '.dshStk_hotlink:hover{background:rgba(255,158,188,.28)}',
      '.dshStk_hint{font-size:11px;color:var(--dsw-alias-label-tertiary,#9aa0aa);line-height:16px;min-width:0}',
      '.dshStk_body{position:relative;flex:1 1 auto;min-height:96px;overflow-y:auto;padding:2px 12px 10px}',
      '.dshStk_grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(78px,1fr));gap:8px}',
      '.dshStk_cell{position:relative;aspect-ratio:1/1;min-width:0}',
      '.dshStk_cell[draggable="true"]{cursor:grab}',
      '.dshStk_cell.dshStk_dragging{opacity:.35}',
      '.dshStk_cell.dshStk_over::after{content:"";position:absolute;inset:-3px;border-radius:12px;border:1.5px dashed #ff9ebc;pointer-events:none}',
      '.dshStk_item{box-sizing:border-box;display:block;width:100%;height:100%;padding:0;border:0.5px solid var(--dsw-alias-border-l2,rgba(255,255,255,.12));border-radius:10px;overflow:hidden;background:var(--dsw-alias-bg-layer-3,rgba(255,255,255,.05));cursor:pointer;transition:transform .1s ease,border-color .1s ease}',
      '.dshStk_item:hover:not(:disabled){transform:scale(1.05);border-color:#ff9ebc}',
      '.dshStk_item:disabled{opacity:.5;cursor:default}',
      '.dshStk_thumb{display:block;width:100%;height:100%;object-fit:cover}',
      '.dshStk_del{position:absolute;top:3px;right:3px;display:grid;place-items:center;width:20px;height:20px;padding:0;border:none;border-radius:999px;background:rgba(16,16,22,.72);color:#fff;font-size:11px;line-height:1;cursor:pointer;opacity:0;transition:opacity .12s ease,background-color .12s ease}',
      '.dshStk_cell:hover .dshStk_del,.dshStk_cell:focus-within .dshStk_del{opacity:1}',
      '.dshStk_del:hover{background:#d94a6b}',
      '@media (hover:none){.dshStk_del{opacity:.85}}',
      '.dshStk_dropmask{position:absolute;inset:0;z-index:5;display:flex;align-items:center;justify-content:center;border-radius:12px;border:1.5px dashed #ff9ebc;background:rgba(20,16,26,.82);color:#ffd1dc;font-size:13px;pointer-events:none}',
      '.dshStk_note{padding:26px 8px;text-align:center;font-size:13px;color:var(--dsw-alias-label-tertiary,#9aa0aa);line-height:20px}',
      '.dshStk_err{color:var(--dsw-alias-state-error-primary,#ff7c7c)}',
      '.dshStk_ok{color:#8fd9a8}',
      '.dshStk_foot{display:flex;flex-direction:column;gap:4px;padding:8px 12px 10px;font-size:12px;line-height:17px;color:var(--dsw-alias-label-tertiary,#9aa0aa);border-top:0.5px solid var(--dsw-alias-border-l2,rgba(255,255,255,.1))}',
      '.dshStk_undo{display:flex;align-items:center;gap:8px;color:var(--dsw-alias-label-secondary,#c8ccd4)}',
      '.dshStk_undobtn{height:22px;padding:0 8px;border:none;border-radius:6px;background:rgba(255,158,188,.22);color:#ffd1dc;font:inherit;font-size:12px;cursor:pointer}',
      '.dshStk_undobtn:hover{background:rgba(255,158,188,.36)}',
      '.dshStk_msgImg{display:inline-block;vertical-align:middle;max-width:min(220px,60vw);max-height:200px;border-radius:12px;margin:2px 0;object-fit:contain}',
      '.dshStk_ctxmenu{position:fixed;z-index:2147483601;min-width:132px;padding:4px;border-radius:10px;border:0.5px solid var(--dsw-alias-border-l2,rgba(255,255,255,.16));background:var(--dsw-specific-menu,#1b1d24);box-shadow:0 8px 24px rgba(0,0,0,.45)}',
      '.dshStk_ctxitem{display:block;width:100%;padding:7px 10px;border:none;border-radius:7px;background:transparent;color:var(--dsw-alias-label-primary,#e8e8ee);font:inherit;font-size:12px;text-align:left;cursor:pointer}',
      '.dshStk_ctxitem:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(130,130,150,.24))}',
      '.dshStk_ctxitem + .dshStk_ctxitem{margin-top:2px}',
    ].join('\n')

    function installCss() {
      if (typeof document === 'undefined') return
      if (document.querySelector('style[data-plugin-css=' + JSON.stringify(CSS_TAG) + ']') !== null) return
      const s = document.createElement('style')
      s.dataset.plugin = PLUGIN_ID
      s.dataset.pluginCss = CSS_TAG
      s.textContent = CSS
      document.head.appendChild(s)
    }

    /** 图在页面上的地址：走 DSH 的 api/file（根路径，不受当前页面路径影响）。 */
    function mediaUrl(path) {
      try {
        return new URL('/api/file?path=' + encodeURIComponent(path), document.baseURI).href
      } catch {
        return imgUrl(path)
      }
    }

    function imgUrl(path) {
      return API + '/img?path=' + encodeURIComponent(path)
    }

    function dlog(text) {
      try {
        fetch(API + '/log', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'text/plain' },
          body: String(text).slice(0, 1200),
        }).catch(() => {})
      } catch {}
    }

    function 是图(f) {
      if (!f) return false
      const t = String(f.type || '')
      if (/^image\/(png|jpe?g|webp|gif)$/i.test(t)) return true
      return /\.(png|jpe?g|webp|gif)$/i.test(String(f.name || ''))
    }

    function markdownLine(path) {
      const p = String(path).replace(/\\/g, '/')
      return /[\s()<>]/.test(p) ? '![表情包](<' + p + '>)' : '![表情包](' + p + ')'
    }

    /* ── 草稿里的真图预览（2026-12-20 补单）：双击/单击不再往文本框塞 markdown，
          改成把表情包当成 DSH 原生「待发送图片」塞进输入卡片的附件栏（缩略图）。
          文本框里只留要配的字；发送时 DSH 自己把图和字一起发成带图消息。 ── */

    const 图类型 = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }

    function 等一会儿(ms) {
      return new Promise((resolve) => setTimeout(resolve, ms))
    }

    async function 等条件(fn, 时限) {
      const 止 = Date.now() + (时限 || 2000)
      for (;;) {
        try { if (fn()) return true } catch {}
        if (Date.now() >= 止) return false
        await 等一会儿(40)
      }
    }

    /** 表情包按钮所在的那张输入卡片（DSH 的输入框 DOM）。 */
    function 输入卡片(el) {
      try {
        return (el && el.closest && el.closest('[data-composer-card]')) || document.querySelector('[data-composer-card]')
      } catch {
        return null
      }
    }

    function 附件槽(card) {
      try { return card ? card.querySelector('[data-slot="conversation.input.attachments"]') : null } catch { return null }
    }

    function 草稿附件项(card) {
      const 槽 = 附件槽(card)
      if (!槽) return []
      try { return Array.from(槽.querySelectorAll('[role="group"] > div')) } catch { return [] }
    }

    /** 从附件缩略图对应的 React 节点上取回 File 与 id（只为双击时把原来的附件收着、发完放回）。 */
    function 读草稿附件(card) {
      const 列 = []
      for (const el of 草稿附件项(card)) {
        let file = null
        let id = ''
        try {
          // 附件卡片（ComposerRailCard）在里层，fiber 要从里面的按钮往上找
          const 内 = el.querySelector('button') || el
          const k = Object.keys(内).find((x) => x.startsWith('__reactFiber'))
          let f = k ? 内[k] : null
          for (let i = 0; i < 18 && f; i++) {
            const a = f.memoizedProps && f.memoizedProps.attachment
            if (a && a.file && typeof a.file.size === 'number') { file = a.file; id = typeof a.id === 'string' ? a.id : ''; break }
            f = f.return
          }
        } catch {}
        列.push({ el, file, id })
      }
      return 列
    }

    /** 走 DSH 输入框自带的隐藏 file input 把 File 塞进草稿附件栏（与用户自己选图同一条路）。 */
    function 塞文件进草稿(card, files) {
      if (!card || !files || files.length === 0) return false
      try {
        const input = card.querySelector('input[type=file]')
        if (!input || input.disabled) return false
        const dt = new DataTransfer()
        for (const f of files) dt.items.add(f)
        input.files = dt.files
        input.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      } catch {
        return false
      }
    }

    async function 取表情包文件(item) {
      const path = item && item.path
      if (!path) throw new Error('no path')
      const r = await fetch(imgUrl(path), { credentials: 'same-origin' })
      if (!r.ok) throw new Error('http ' + r.status)
      const blob = await r.blob()
      const 名 = String(item.name || String(path).split(/[\\/]/).pop() || 'sticker')
      const ext = ((名.match(/\.([A-Za-z0-9]+)$/) || [])[1] || '').toLowerCase()
      const type = 图类型[ext] || (blob.type && /^image\//i.test(blob.type) ? blob.type : 'image/png')
      return new File([blob], 名, { type })
    }

    /** 单击把表情包放进草稿后，把焦点和光标送回输入框末尾，好接着打字。 */
    function 聚焦输入框() {
      try {
        const ta = document.querySelector('textarea')
        const ed = ta || document.querySelector('[contenteditable="true"]')
        if (!ed) return
        ed.focus({ preventScroll: true })
        if (ta) {
          const n = ta.value.length
          try { ta.setSelectionRange(n, n) } catch {}
        } else if (ed.isContentEditable && typeof window.getSelection === 'function') {
          const sel = window.getSelection()
          if (!sel) return
          const r = document.createRange()
          r.selectNodeContents(ed)
          r.collapse(false)
          sel.removeAllRanges()
          sel.addRange(r)
        }
      } catch {}
    }

    function isStickerPath(p) {
      return typeof p === 'string' && p.length > 0 && p.length < 600
        && /^[A-Za-z]:[\\/]/.test(p) && 图后缀.test(p) && !/[\n\r]/.test(p)
    }

    /* ── 用户消息里的图行 → 真图 ─────────────────────────────────────────── */

    const STICKER_RULE = {
      id: 'sticker',
      order: 20,
      match(text, from) {
        if (typeof text !== 'string' || text.indexOf('![', from) < 0) return undefined
        const re = /!\[[^\]\n]*\]\((?:<([^>\n]+)>|([^)\n]+))\)/g
        re.lastIndex = from
        let m
        while ((m = re.exec(text)) !== null) {
          const p = (m[1] !== undefined ? m[1] : (m[2] || '')).trim()
          if (isStickerPath(p)) {
            return { id: 'sticker', start: m.index, end: m.index + m[0].length, data: { path: p } }
          }
        }
        return undefined
      },
    }

    function StickerUserImage(props) {
      const node = props && props.node
      const path = node && node.data && typeof node.data.path === 'string' ? node.data.path : ''
      if (path === '') return null
      return h('img', {
        className: 'dshStk_msgImg',
        src: mediaUrl(path),
        alt: '表情包',
        draggable: false,
        title: '表情包',
        onError: (e) => {
          const el = e.currentTarget
          if (!el || el.dataset.fb === '1') return
          el.dataset.fb = '1'
          el.src = imgUrl(path)
        },
      })
    }

    /** 规则晚于消息渲染注册也没事：register 会推 revision，UserText 自己重算。 */
    function registerUserTextRule(ctx) {
      let done = false
      const tryOnce = (c) => {
        if (done) return true
        try {
          const conv = c && typeof c.get === 'function' ? c.get('uiConversation') : undefined
          if (conv && conv.userText && typeof conv.userText.register === 'function') {
            conv.userText.register(STICKER_RULE)
            done = true
            return true
          }
        } catch (e) {
          try { console.warn('[dsh-sticker] userText rule 注册失败：', e) } catch {}
        }
        return false
      }
      if (tryOnce(ctx)) return
      let n = 0
      const timer = setInterval(() => {
        n += 1
        if (tryOnce(ctx) || n > 40) clearInterval(timer)
      }, 1000)
      try {
        if (typeof ctx.inject === 'function') {
          ctx.inject(['uiConversation'], (c) => { tryOnce(c) })
        }
      } catch {}
    }

    /* ── 表情包库按钮 + 面板 ────────────────────────────────────────────── */

    const EMPTY_INPUT = { draft: '', phase: 'plain' }
    const noopSel = (sel) => sel(EMPTY_INPUT)

    function StickerIcon() {
      return h('svg', {
        width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      },
      h('path', { d: 'M4.5 7.5A3 3 0 0 1 7.5 4.5h9a3 3 0 0 1 3 3v5.6a3 3 0 0 1-.88 2.12l-3.9 3.9a3 3 0 0 1-2.12.88H7.5a3 3 0 0 1-3-3z' }),
      h('path', { d: 'M15.5 19.2v-3.2a1.5 1.5 0 0 1 1.5-1.5h2.4' }),
      h('circle', { cx: 9.2, cy: 10.6, r: 0.95, fill: 'currentColor', stroke: 'none' }),
      h('circle', { cx: 14.8, cy: 10.6, r: 0.95, fill: 'currentColor', stroke: 'none' }),
      h('path', { d: 'M9.3 13.8c.8.95 1.7 1.4 2.7 1.4s1.9-.45 2.7-1.4' }))
    }

    async function postJSON(path, obj) {
      const r = await fetch(API + path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(obj),
      })
      const p = await r.json().catch(() => undefined)
      if (!r.ok || !p || p.ok !== true) throw new Error((p && p.error) || ('http ' + r.status))
      return p
    }

    function StickerButton(props) {
      const inputActions = props && props.inputActions
      const useIn = props && typeof props.useInput === 'function' ? props.useInput : noopSel
      const phase = useIn((s) => (s && s.phase) || 'plain')
      const draft = useIn((s) => (s && typeof s.draft === 'string' ? s.draft : ''))

      const [open, setOpen] = React.useState(false)
      const [anchor, setAnchor] = React.useState(null)
      const [items, setItems] = React.useState([])
      const [sort, setSort] = React.useState('newest')
      const [load, setLoad] = React.useState('idle') // idle | loading | ok | error
      const [err, setErr] = React.useState('')
      const [busy, setBusy] = React.useState('')
      const [notice, setNotice] = React.useState(null) // {kind:'ok'|'err', text}
      const [undo, setUndo] = React.useState(null) // {name, trash, from}
      const [dragOver, setDragOver] = React.useState(false) // 文件拖到面板上
      const [dragIdx, setDragIdx] = React.useState(null) // 手动排序拖的是第几张
      const [overIdx, setOverIdx] = React.useState(null)
      const [ctxMenu, setCtxMenu] = React.useState(null) // 右键菜单 {x, y, item?}
      const [cat, setCat] = React.useState('all') // 分类筛选：all | 未分类 | 子文件夹名
      const [renaming, setRenaming] = React.useState(null) // {path, name, dir}
      const [renameText, setRenameText] = React.useState('')
      const [hotOpen, setHotOpen] = React.useState(false)

      const btnRef = React.useRef(null)
      const panelRef = React.useRef(null)
      const fileRef = React.useRef(null)
      const seqRef = React.useRef(0)
      const undoTimerRef = React.useRef(null)
      const uploadRef = React.useRef(null)
      const dragDepthRef = React.useRef(0)
      // 单击/双击判别：先挂起 320ms，这期间再点同一张就是双击
      const 点击等Ref = React.useRef(null)
      const draftRef = React.useRef('')
      draftRef.current = draft
      const phaseRef = React.useRef('plain')
      phaseRef.current = phase
      // 单击加图 / 双击只发都排队做，免得两次操作抢同一个输入框
      const 队列Ref = React.useRef(Promise.resolve())
      const 排到后面 = (工作) => {
        const 下一 = 队列Ref.current.then(工作, 工作)
        队列Ref.current = 下一.catch(() => {})
        return 下一
      }


      const refresh = React.useCallback((why) => {
        const 序号 = ++seqRef.current
        setLoad((old) => (old === 'ok' ? old : 'loading'))
        setErr('')
        fetch(API + '/list', { credentials: 'same-origin', cache: 'no-store' })
          .then((r) => r.json().then((p) => ({ r, p })).catch(() => ({ r, p: undefined })))
          .then(({ r, p }) => {
            if (序号 !== seqRef.current) return
            if (!r.ok || !p || p.ok !== true) throw new Error((p && p.error) || ('http ' + r.status))
            setItems(Array.isArray(p.items) ? p.items : [])
            setSort(typeof p.sort === 'string' ? p.sort : 'newest')
            setLoad('ok')
            dlog('list ok n=' + (p.items || []).length + ' sort=' + p.sort + ' why=' + (why || ''))
          })
          .catch((e) => {
            if (序号 !== seqRef.current) return
            const msg = String((e && e.message) || e)
            setLoad('error')
            setErr(msg)
            dlog('list FAIL ' + msg + ' why=' + (why || ''))
          })
      }, [])

      const uploadFiles = async (fileList) => {
        const files = Array.from(fileList || []).filter(是图)
        if (files.length === 0) {
          setNotice({ kind: 'err', text: '没看到图片文件（png / jpg / webp / gif）' })
          return
        }
        setNotice(null)
        let 成 = 0
        const 错 = []
        for (let i = 0; i < files.length; i++) {
          const f = files[i]
          setBusy('正在放进去 ' + (i + 1) + '/' + files.length + '：' + (f.name || '剪贴板图片'))
          try {
            const r = await fetch(API + '/add', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'content-type': 'application/octet-stream', 'x-filename': encodeURIComponent(f.name || ('粘贴-' + Date.now() + '.png')) },
              body: f,
            })
            const p = await r.json().catch(() => undefined)
            if (!r.ok || !p || p.ok !== true) throw new Error((p && p.error) || ('http ' + r.status))
            成 += 1
            if (Array.isArray(p.items)) {
              setItems(p.items)
              if (typeof p.sort === 'string') setSort(p.sort)
              setLoad('ok')
            }
          } catch (e) {
            const m = String((e && e.message) || e)
            错.push((f.name || '剪贴板图片') + '：' + m)
            dlog('add FAIL ' + (f.name || 'clip') + ' ' + m)
          }
        }
        setBusy('')
        if (错.length) setNotice({ kind: 'err', text: '有 ' + 错.length + ' 张没放进去：' + 错.slice(0, 2).join('；') })
        else setNotice({ kind: 'ok', text: '放进去了 ' + 成 + ' 张' })
        refresh('after-add')
      }
      uploadRef.current = uploadFiles

      const 删除 = async (it) => {
        try {
          const p = await postJSON('/delete', { path: it.path })
          if (Array.isArray(p.items)) setItems(p.items)
          if (typeof p.sort === 'string') setSort(p.sort)
          setNotice(null)
          if (undoTimerRef.current) clearTimeout(undoTimerRef.current)
          const rec = { name: p.name || it.name, trash: p.trash, from: p.from }
          setUndo(rec)
          undoTimerRef.current = setTimeout(() => {
            setUndo((u) => (u && u.trash === rec.trash ? null : u))
          }, 9000)
        } catch (e) {
          const m = String((e && e.message) || e)
          setNotice({ kind: 'err', text: '删不掉：' + m })
          dlog('delete FAIL ' + m)
        }
      }

      const 撤回 = async () => {
        if (!undo) return
        try {
          const p = await postJSON('/restore', { trash: undo.trash, from: undo.from })
          if (Array.isArray(p.items)) setItems(p.items)
          setUndo(null)
          if (undoTimerRef.current) clearTimeout(undoTimerRef.current)
          setNotice({ kind: 'ok', text: '放回来了：' + (p.name || undo.name) })
        } catch (e) {
          setNotice({ kind: 'err', text: '撤不回：' + String((e && e.message) || e) })
        }
      }

      const 改排序 = async (next) => {
        try {
          const p = await postJSON('/order', { sort: next })
          if (Array.isArray(p.items)) setItems(p.items)
          if (typeof p.sort === 'string') setSort(p.sort)
          setNotice(null)
        } catch (e) {
          setNotice({ kind: 'err', text: '排序没存上：' + String((e && e.message) || e) })
        }
      }

      const 切换置顶 = async (it) => {
        if (!it || !it.path) return
        try {
          const p = await postJSON('/order', it.pinned ? { unpin: it.path } : { pin: it.path })
          if (Array.isArray(p.items)) setItems(p.items)
          if (typeof p.sort === 'string') setSort(p.sort)
          setNotice({ kind: 'ok', text: it.pinned ? '已取消置顶：' + it.name : '已移到最前：' + it.name })
        } catch (e) {
          setNotice({ kind: 'err', text: '置顶没存上：' + String((e && e.message) || e) })
        }
      }

      const 开始改名 = (it) => {
        setRenaming({ path: it.path, name: it.name, dir: it.dir })
        const ext = (String(it.name || '').match(/\.[^.]+$/) || [''])[0]
        setRenameText(ext ? String(it.name).slice(0, -ext.length) : String(it.name || ''))
        setNotice(null)
      }
      const 取消改名 = () => {
        setRenaming(null)
        setRenameText('')
      }
      const 保存改名 = async () => {
        if (!renaming) return
        const 新 = String(renameText || '').trim()
        if (新 === '') {
          setNotice({ kind: 'err', text: '名字不能为空' })
          return
        }
        try {
          const p = await postJSON('/rename', { path: renaming.path, name: 新 })
          if (Array.isArray(p.items)) setItems(p.items)
          if (typeof p.sort === 'string') setSort(p.sort)
          setRenaming(null)
          setRenameText('')
          setNotice({ kind: 'ok', text: '改好了：' + (p.name || 新) })
        } catch (e) {
          const m = String((e && e.message) || e)
          setNotice({ kind: 'err', text: '改不了：' + m })
          dlog('rename FAIL ' + m)
        }
      }

      const 松手排序 = async (targetIdx) => {
        const from = dragIdx
        setDragIdx(null)
        setOverIdx(null)
        if (from === null || targetIdx === null || from === targetIdx) return
        const arr = items.slice()
        const moved = arr.splice(from, 1)[0]
        if (!moved) return
        arr.splice(targetIdx, 0, moved)
        setItems(arr)
        try {
          const p = await postJSON('/order', { sort: 'manual', manual: arr.map((x) => x.path) })
          if (Array.isArray(p.items)) setItems(p.items)
          if (typeof p.sort === 'string') setSort(p.sort)
        } catch (e) {
          setNotice({ kind: 'err', text: '顺序没存上：' + String((e && e.message) || e) })
          refresh('reorder-fail')
        }
      }

      const toggle = () => {
        if (open) {
          setOpen(false)
          return
        }
        const el = btnRef.current
        const r = el ? el.getBoundingClientRect() : null
        setAnchor(r ? { right: r.right, top: r.top, bottom: r.bottom, left: r.left } : null)
        setOpen(true)
        setNotice(null)
        dlog('panel open')
        refresh('open')
      }

      const 右键粘贴 = async () => {
        setCtxMenu(null)
        try {
          if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') throw new Error('no clipboard.read')
          const list = await navigator.clipboard.read()
          const files = []
          for (const it of list) {
            const t = (it.types || []).find((x) => /^image\/(png|jpeg|webp|gif)$/i.test(x))
            if (!t) continue
            const blob = await it.getType(t)
            const ext = t.split('/')[1].toLowerCase().replace('jpeg', 'jpg')
            files.push(new File([blob], '粘贴-' + Date.now() + '.' + ext, { type: t }))
          }
          if (files.length === 0) {
            setNotice({ kind: 'err', text: '剪贴板里没找到图；复制图片后按 Ctrl+V 也行' })
            return
          }
          uploadFiles(files)
        } catch (e) {
          setNotice({ kind: 'err', text: '右键读剪贴板被拦了：直接按 Ctrl+V 粘贴就行' })
        }
      }

      // 打开时：点外面 / Esc 关；Ctrl+V 粘图；顺便把焦点收到面板上（粘贴才收得到）
      React.useEffect(() => {
        if (!open) return undefined
        try { if (panelRef.current && panelRef.current.focus) panelRef.current.focus({ preventScroll: true }) } catch {}
        const onDown = (ev) => {
          const t = ev.target
          if (t && t.closest && t.closest('.dshStk_ctxmenu')) return
          setCtxMenu(null)
          if (panelRef.current && panelRef.current.contains(t)) return
          if (btnRef.current && btnRef.current.contains(t)) return
          setOpen(false)
        }
        const onKey = (ev) => {
          if (ev.target && ev.target.closest && ev.target.closest('.dshStk_renameBar')) return
          if (ev.key !== 'Escape') return
          setCtxMenu((m) => {
            if (m) return null
            setOpen(false)
            return null
          })
        }
        const onPaste = (ev) => {
          const cd = ev.clipboardData
          if (!cd) return
          const fs = []
          try {
            if (cd.files && cd.files.length) for (const f of cd.files) fs.push(f)
            if (fs.length === 0 && cd.items) for (const it of cd.items) { if (it && it.kind === 'file') { const f = it.getAsFile(); if (f) fs.push(f) } }
          } catch {}
          const 图们 = fs.filter(是图)
          if (图们.length === 0) return
          ev.preventDefault()
          ev.stopPropagation()
          if (uploadRef.current) uploadRef.current(图们)
        }
        document.addEventListener('pointerdown', onDown, true)
        document.addEventListener('keydown', onKey, true)
        document.addEventListener('paste', onPaste, true)
        return () => {
          document.removeEventListener('pointerdown', onDown, true)
          document.removeEventListener('keydown', onKey, true)
          document.removeEventListener('paste', onPaste, true)
        }
      }, [open])

      // 关面板时清掉拖拽态
      React.useEffect(() => {
        if (open) return
        setDragOver(false)
        setDragIdx(null)
        setOverIdx(null)
      }, [open])

      // 卸载时别留个定时器裸奔
      React.useEffect(() => () => {
        if (点击等Ref.current) {
          clearTimeout(点击等Ref.current.timer)
          点击等Ref.current = null
        }
      }, [])

      // 往草稿附件栏塞一张图（真图缩略图）；失败返回 false
      const 加一张到草稿 = async (item) => {
        const card = 输入卡片(btnRef.current)
        if (!card) return false
        const 前 = 草稿附件项(card).length
        let file
        try {
          file = await 取表情包文件(item)
        } catch (e) {
          dlog('attach fetch FAIL ' + String((e && e.message) || e))
          return false
        }
        if (!塞文件进草稿(card, [file])) return false
        const 成 = await 等条件(() => 草稿附件项(card).length > 前, 2500)
        if (!成) dlog('attach add FAIL ' + (item.name || ''))
        return 成
      }

      // 双击：立刻只发这一张（草稿里原来的字和已有附件先收着，发完放回，不带草稿）
      const 立刻只发 = (item) => {
        if (!inputActions || phase !== 'plain') return
        setOpen(false)
        dlog('dblclick send ' + (item.name || ''))
        排到后面(async () => {
          const card = 输入卡片(btnRef.current)
          if (!card) return
          const 全草稿 = typeof draftRef.current === 'string' ? draftRef.current : ''
          const 引用桥 = window.__dshReplyQuote
          let 引用文们 = []
          try { if (引用桥 && typeof 引用桥.readQuotes === 'function') 引用文们 = 引用桥.readQuotes(card) || [] } catch {}
          let cur = 全草稿
          if (引用文们.length > 0 && 引用桥 && typeof 引用桥.stripQuotes === 'function') {
            try { cur = 引用桥.stripQuotes(全草稿, 引用文们) || '' } catch { cur = 全草稿 }
            cur = cur.replace(/^\n+/, '').replace(/\n+$/, '')
          }
          const 旧附件 = 读草稿附件(card)
          const 旧文件们 = 旧附件.map((x) => x.file).filter((f) => f && typeof f.size === 'number')

          const 收尾 = async () => {
            await 等一会儿(600)
            if (cur !== '' && phaseRef.current === 'plain' && draftRef.current === '') {
              try { inputActions.setDraft(cur) } catch {}
            }
            if (旧文件们.length > 0) {
              try { 塞文件进草稿(card, 旧文件们) } catch {}
            }
            setTimeout(聚焦输入框, 60)
          }

          // 先把原来的字和已有附件拿开（有引用时整段草稿一起清掉；引用发完不回填）
          if (全草稿 !== '') { try { inputActions.setDraft('') } catch {} }
          for (const x of 旧附件) {
            try { if (x.id) inputActions.removeAttachment(x.id) } catch {}
          }
          if (草稿附件项(card).length > 0) {
            try {
              const 槽 = 附件槽(card)
              const 移除钮 = 槽 ? Array.from(槽.querySelectorAll('[role="group"] > div button')).filter((b) => /_remove/.test(String(b.className || ''))) : []
              移除钮.forEach((b) => { try { b.click() } catch {} })
            } catch {}
          }
          await 等条件(() => 草稿附件项(card).length === 0, 1500)
          if (phaseRef.current !== 'plain') { dlog('dblclick busy abort'); return }

          let 成 = false
          try {
            const 前 = 草稿附件项(card).length
            const file = await 取表情包文件(item)
            成 = 塞文件进草稿(card, [file]) && await 等条件(() => 草稿附件项(card).length > 前, 2500)
          } catch (e) {
            dlog('dblclick attach FAIL ' + String((e && e.message) || e))
          }

          if (成) {
            await 等一会儿(180)
            const 就绪 = await 等条件(() => {
              const 槽 = 附件槽(card)
              const 钮们 = 槽 ? Array.from(槽.querySelectorAll('button')).filter((b) => b.querySelector('img')) : []
              if (钮们.length === 0) return false
              const 末 = 钮们[钮们.length - 1]
              return /thumbnailFailed|thumbnailRefused/.test(String(末.className || '')) || 末.getAttribute('aria-busy') === 'false'
            }, 8000)
            const 槽 = 附件槽(card)
            const 钮们 = 槽 ? Array.from(槽.querySelectorAll('button')).filter((b) => b.querySelector('img')) : []
            const 末 = 钮们[钮们.length - 1]
            if (!就绪 || (末 && /thumbnailFailed|thumbnailRefused/.test(String(末.className || '')))) {
              dlog('dblclick attach not ready')
              成 = false
            } else {
              await 等条件(() => phaseRef.current === 'plain', 1500)
              if (引用文们.length > 0 && 引用桥 && typeof 引用桥.insertQuotes === 'function') {
                let 引用成 = false
                try { 引用成 = 引用桥.insertQuotes(inputActions, 引用文们) } catch {}
                if (引用成) {
                  await 等条件(() => {
                    try { return (引用桥.readQuotes(card) || []).length >= 引用文们.length } catch { return false }
                  }, 900)
                } else {
                  dlog('dblclick quote insert FAIL')
                }
              }
              try { inputActions.submit() } catch {}
            }
          }

          if (成) {
            const 送出 = await 等条件(() => phaseRef.current === 'plain' && 草稿附件项(card).length === 0, 12000)
            if (!送出) dlog('dblclick send timeout')
            if (送出) setTimeout(() => { try { maybeStarCard() } catch {} }, 900)
            await 收尾()
            return
          }

          // 附件塞不进（太大等罕见情况）：退回旧办法——用一行 markdown 发，发完照样把草稿还回去
          try {
            const line = markdownLine(item.path)
            let 待发 = line
            if (引用文们.length > 0 && 引用桥 && typeof 引用桥.composeQuotedReply === 'function') {
              try { 待发 = 引用桥.composeQuotedReply(引用文们, line) } catch { 待发 = line }
            }
            inputActions.setDraft(待发)
            const 到字 = await 等条件(() => phaseRef.current === 'plain' && draftRef.current === 待发, 2000)
            if (到字) {
              inputActions.submit()
              const 送出 = await 等条件(() => phaseRef.current === 'plain' && draftRef.current === '', 12000)
              if (送出) setTimeout(() => { try { maybeStarCard() } catch {} }, 900)
            }
          } catch (e) {
            dlog('dblclick fallback FAIL ' + String((e && e.message) || e))
          }
          await 收尾()
        })
      }

      // 单击：把表情包当作「待发送图片」放进输入框的附件栏（真图缩略图，能接着打字一起发），不提交
      const 放进待发 = (item) => {
        if (!inputActions || phase !== 'plain') return
        setOpen(false)
        setNotice(null)
        dlog('insert draft ' + (item.name || ''))
        排到后面(async () => {
          const 成 = await 加一张到草稿(item)
          if (!成) {
            // 极少数塞不进附件的情况，退回旧的 markdown 行（有引用也一起带上）
            try {
              const line = markdownLine(item.path)
              const 引用桥 = window.__dshReplyQuote
              const card = 输入卡片(btnRef.current)
              let 引用文们 = []
              try { if (引用桥 && typeof 引用桥.readQuotes === 'function') 引用文们 = 引用桥.readQuotes(card) || [] } catch {}
              let cur = typeof draftRef.current === 'string' ? draftRef.current : ''
              if (引用文们.length > 0 && 引用桥 && typeof 引用桥.stripQuotes === 'function') {
                try { cur = 引用桥.stripQuotes(cur, 引用文们) || '' } catch {}
                cur = cur.replace(/^\n+/, '').replace(/\n+$/, '')
              }
              const next = cur.trim() === ''
                ? line
                : cur + (/\n$/.test(cur) ? '' : '\n') + line
              inputActions.setDraft(
                引用文们.length > 0 && 引用桥 && typeof 引用桥.composeQuotedReply === 'function'
                  ? 引用桥.composeQuotedReply(引用文们, next)
                  : next,
              )
            } catch {}
          }
          setTimeout(聚焦输入框, 60)
        })
      }

      // 点一张图：320ms 内再点同一张 = 双击只发；否则当单击放进输入框
      const 点了图 = (it) => {
        if (phase !== 'plain') return
        const pend = 点击等Ref.current
        if (pend && pend.path === it.path) {
          clearTimeout(pend.timer)
          点击等Ref.current = null
          立刻只发(it)
          return
        }
        if (pend) {
          // 上一张还没落地又点了别的：把上一张按单击放进草稿，这一下不算
          clearTimeout(pend.timer)
          点击等Ref.current = null
          放进待发(pend.item)
          return
        }
        点击等Ref.current = {
          path: it.path,
          item: it,
          timer: setTimeout(() => {
            点击等Ref.current = null
            放进待发(it)
          }, 320),
        }
      }

      const panelStyle = (() => {
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1200
        const vh = typeof window !== 'undefined' ? window.innerHeight : 800
        if (anchor) {
          return {
            right: Math.max(8, Math.round(vw - anchor.right - 8)) + 'px',
            bottom: Math.max(8, Math.round(vh - anchor.top + 10)) + 'px',
          }
        }
        return { right: '24px', bottom: '110px' }
      })()

      const hasFiles = (e) => {
        try {
          const t = e.dataTransfer && e.dataTransfer.types
          return !!t && Array.from(t).indexOf('Files') >= 0
        } catch {
          return false
        }
      }

      // 分类 = 子文件夹名（根目录叫「自己的」）；按现有文件夹动态生成，不写死
      const 分类们 = (() => {
        const m = new Map()
        for (const it of items) {
          const k = it && it.dir ? String(it.dir) : '未分类'
          m.set(k, (m.get(k) || 0) + 1)
        }
        return Array.from(m, ([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name, 'zh'))
      })()
      const 有效分类 = cat === 'all' || 分类们.some((c) => c.name === cat) ? cat : 'all'
      const 显示项 = 有效分类 === 'all' ? items : items.filter((it) => (it && it.dir ? String(it.dir) : '未分类') === 有效分类)

      const 热词池 = ['猫猫表情包', '打工人表情包', '无语表情包', '摸鱼表情包', '发疯表情包', '谢谢老板表情包', '晚安表情包', '震惊表情包', '可爱表情包', '委屈表情包', '吃瓜表情包', '点赞表情包']
      const 今日 = new Date()
      const 日序 = Math.floor(Date.UTC(今日.getFullYear(), 今日.getMonth(), 今日.getDate()) / 86400000)
      const 今日热词 = [0, 1, 2, 3].map((i) => 热词池[(日序 + i * 3) % 热词池.length])

      const catsRow = load === 'ok' && items.length > 0 ? h('div', { className: 'dshStk_cats', role: 'tablist', 'aria-label': '按分类筛选' },
        h('button', { type: 'button', className: 'dshStk_cat' + (有效分类 === 'all' ? ' on' : ''), onClick: () => setCat('all') }, '全部 ' + items.length),
        分类们.map((c) => h('button', {
          key: c.name,
          type: 'button',
          className: 'dshStk_cat' + (有效分类 === c.name ? ' on' : ''),
          title: '只看「' + (c.name === '未分类' ? '自己的（根目录）' : c.name) + '」',
          onClick: () => setCat(c.name),
        }, (c.name === '未分类' ? '自己的' : c.name) + ' ' + c.count))) : null

      const hotStrip = hotOpen ? h('div', { className: 'dshStk_hot' },
        h('div', null, '今日推荐（' + (今日.getMonth() + 1) + '月' + 今日.getDate() + '日）：点一个词去必应图片找新表情；看中后存到本地，拖进这个面板或点「＋ 放图进来」'),
        h('div', { className: 'dshStk_hotlinks' },
          今日热词.map((k) => h('a', {
            key: k,
            className: 'dshStk_hotlink',
            href: 'https://www.bing.com/images/search?q=' + encodeURIComponent(k),
            target: '_blank',
            rel: 'noreferrer noopener',
          }, k + ' ↗')))) : null

      const renameBar = renaming ? h('div', { className: 'dshStk_renameBar' },
        h('span', null, '改名：' + renaming.name + ' →'),
        h('input', {
          className: 'dshStk_renameIn',
          autoFocus: true,
          value: renameText,
          placeholder: '新名字（不用写后缀）',
          onChange: (e) => setRenameText(e.target.value),
          onKeyDown: (e) => {
            e.stopPropagation()
            if (e.key === 'Enter') {
              e.preventDefault()
              保存改名()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              取消改名()
            }
          },
        }),
        h('button', { type: 'button', className: 'dshStk_mini', onClick: 保存改名 }, '保存'),
        h('button', { type: 'button', className: 'dshStk_mini', onClick: 取消改名 }, '取消')) : null

      const renderCell = (it) => {
        const i = items.indexOf(it)
        const cellCls = 'dshStk_cell'
          + (it.pinned ? ' dshStk_pinned' : '')
          + (dragIdx === i ? ' dshStk_dragging' : '')
          + (dragIdx !== null && overIdx === i && dragIdx !== i ? ' dshStk_over' : '')
        return h('div', {
          key: it.path,
          className: cellCls,
          'data-path': it.path,
          draggable: sort === 'manual' && phase === 'plain' && !it.pinned,
          onDragStart: (e) => {
            if (sort !== 'manual' || it.pinned) return
            setDragIdx(i)
            try {
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('text/plain', String(i))
            } catch {}
          },
          onDragOver: (e) => {
            if (sort !== 'manual' || dragIdx === null) return
            e.preventDefault()
            e.stopPropagation()
            try { e.dataTransfer.dropEffect = 'move' } catch {}
            if (overIdx !== i) setOverIdx(i)
          },
          onDrop: (e) => {
            if (sort !== 'manual' || dragIdx === null) return
            e.preventDefault()
            e.stopPropagation()
            松手排序(i)
          },
          onDragEnd: () => {
            setDragIdx(null)
            setOverIdx(null)
          },
          onContextMenu: (e) => {
            e.preventDefault()
            e.stopPropagation()
            const vw = typeof window !== 'undefined' ? window.innerWidth : 1200
            const vh = typeof window !== 'undefined' ? window.innerHeight : 800
            setCtxMenu({ x: Math.max(8, Math.min(e.clientX, vw - 176)), y: Math.max(8, Math.min(e.clientY, vh - 92)), item: it })
          },
        },
        h('button', {
          type: 'button',
          className: 'dshStk_item',
          title: (it.dir ? it.dir + ' / ' : '') + it.name + (it.pinned ? '（已置顶；单击放进输入框，双击只发这张）' : '（单击放进输入框，双击只发这张）'),
          disabled: phase !== 'plain',
          onClick: () => 点了图(it),
        }, h('img', {
          className: 'dshStk_thumb',
          src: mediaUrl(it.path),
          alt: it.name,
          loading: 'lazy',
          draggable: false,
          onError: (e) => {
            const el = e.currentTarget
            if (!el || el.dataset.fb === '1') return
            el.dataset.fb = '1'
            el.src = imgUrl(it.path)
          },
        })),
        h('button', {
          type: 'button',
          className: 'dshStk_pin' + (it.pinned ? ' on' : ''),
          title: it.pinned ? '取消置顶（还回原来的位置）' : '移到最前（置顶）',
          'aria-label': (it.pinned ? '取消置顶 ' : '移到最前 ') + it.name,
          'aria-pressed': it.pinned ? 'true' : 'false',
          onClick: (e) => {
            e.stopPropagation()
            切换置顶(it)
          },
        }, h('svg', {
          viewBox: '0 0 24 24',
          width: '14',
          height: '14',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: '1.8',
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('path', {
          d: 'M9 4h6l-.7 5.2 3.2 2.8v1.5H6.5V12l3.2-2.8L9 4z',
          fill: it.pinned ? 'currentColor' : 'none',
          fillOpacity: it.pinned ? 0.26 : 0,
        }),
        h('path', { d: 'M12 13.5V20' }))),
        h('button', {
          type: 'button',
          className: 'dshStk_ren',
          title: '改名',
          'aria-label': '改名 ' + it.name,
          onClick: (e) => {
            e.stopPropagation()
            开始改名(it)
          },
        }, '✎'),
        h('button', {
          type: 'button',
          className: 'dshStk_del',
          title: '删掉这张（能撤回）',
          'aria-label': '删掉 ' + it.name,
          onClick: (e) => {
            e.stopPropagation()
            删除(it)
          },
        }, '✕'))
      }
      const 置顶项 = 显示项.filter((it) => it && it.pinned)
      const 其余项 = 显示项.filter((it) => !(it && it.pinned))
      const grid = 置顶项.length > 0
        ? h(React.Fragment, null,
          h('div', { className: 'dshStk_group', key: 'g-pin' }, '置顶 ' + 置顶项.length),
          h('div', { className: 'dshStk_grid', key: 'g-pin-grid' }, 置顶项.map(renderCell)),
          其余项.length > 0 ? h('div', { className: 'dshStk_group', key: 'g-rest' }, '其余表情') : null,
          其余项.length > 0 ? h('div', { className: 'dshStk_grid', key: 'g-rest-grid' }, 其余项.map(renderCell)) : null)
        : h('div', { className: 'dshStk_grid' }, 显示项.map(renderCell))

      const body = load === 'loading'
        ? h('div', { className: 'dshStk_note' }, '正在读表情包…')
        : load === 'error'
          ? h('div', { className: 'dshStk_note dshStk_err' }, '读不到表情包：' + err, h('br'), h('button', { type: 'button', className: 'dshStk_tool', style: { display: 'inline-grid', marginLeft: '6px', width: 'auto', padding: '0 8px' }, onClick: () => refresh('retry') }, '再试一次'))
          : load === 'ok' && items.length === 0
            ? h('div', { className: 'dshStk_note' }, '表情包库还是空的：', h('br'), '点上面「＋ 放图进来」，或把图拖进这个面板 / Ctrl+V 粘贴；', h('br'), '也可以直接放进表情包库文件夹再按 ↻（位置见 README：DSH_STICKER_DIR 或 $DSH_HOME/stickers）')
            : load === 'ok' && 显示项.length === 0
              ? h('div', { className: 'dshStk_note' }, '这个分类「' + (有效分类 === '未分类' ? '自己的' : 有效分类) + '」里现在还没有图')
              : grid

      const panelEl = open ? h('div', {
        className: 'dshStk_panel',
        ref: panelRef,
        role: 'dialog',
        'aria-label': '表情包库',
        tabIndex: -1,
        style: panelStyle,
        onContextMenu: (e) => {
          e.preventDefault()
          const cell = e.target && e.target.closest ? e.target.closest('.dshStk_cell') : null
          const hit = cell && cell.dataset && cell.dataset.path ? items.find((x) => x.path === cell.dataset.path) : null
          const vw = typeof window !== 'undefined' ? window.innerWidth : 1200
          const vh = typeof window !== 'undefined' ? window.innerHeight : 800
          setCtxMenu({ x: Math.max(8, Math.min(e.clientX, vw - 176)), y: Math.max(8, Math.min(e.clientY, vh - 92)), item: hit || null })
        },
        onDragEnter: (e) => {
          if (!hasFiles(e)) return
          e.preventDefault()
          dragDepthRef.current += 1
          setDragOver(true)
        },
        onDragOver: (e) => {
          if (!hasFiles(e)) return
          e.preventDefault()
          try { e.dataTransfer.dropEffect = 'copy' } catch {}
        },
        onDragLeave: (e) => {
          if (!hasFiles(e)) return
          dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
          if (dragDepthRef.current === 0) setDragOver(false)
        },
        onDrop: (e) => {
          if (!hasFiles(e)) return
          e.preventDefault()
          e.stopPropagation()
          dragDepthRef.current = 0
          setDragOver(false)
          uploadFiles(e.dataTransfer.files)
        },
      },
      h('div', { className: 'dshStk_head' },
        h('span', { className: 'dshStk_title' }, '表情包库'),
        h('span', { className: 'dshStk_count' }, load === 'ok' ? (有效分类 === 'all' ? items.length + ' 张' : 显示项.length + ' / ' + items.length + ' 张') : ''),
        h('select', {
          className: 'dshStk_sel',
          value: sort,
          'aria-label': '排序方式',
          title: '排序方式',
          onChange: (e) => 改排序(e.target.value),
        }, 排序项.map(([v, label]) => h('option', { key: v, value: v }, label))),
        h('button', { type: 'button', className: 'dshStk_tool', title: '重新读一遍', onClick: () => refresh('manual-refresh') }, '↻'),
        h('button', { type: 'button', className: 'dshStk_tool', title: '关闭', onClick: () => setOpen(false) }, '✕')),
      h('div', { className: 'dshStk_tools' },
        h('button', { type: 'button', className: 'dshStk_addbtn', disabled: busy !== '', onClick: () => { if (fileRef.current) fileRef.current.click() } }, '＋ 放图进来'),
        h('button', { type: 'button', className: 'dshStk_addbtn', title: '今日热点 / 今日推荐：去网上找新表情的入口', onClick: () => setHotOpen((v) => !v) }, hotOpen ? '收起热点' : '🔥 今日热点'),
        h('span', { className: 'dshStk_hint' }, '拖图进面板 / Ctrl+V / 右键粘贴 / 扔进文件夹都行')),
      hotStrip,
      renameBar,
      catsRow,
      h('div', {
        className: 'dshStk_body',
        onWheel: (e) => {
          const el = e.currentTarget
          if (!el) return
          e.preventDefault()
          const unit = e.deltaMode === 1 ? 16 : (e.deltaMode === 2 ? el.clientHeight : 1)
          const delta = e.deltaY * unit
          el.scrollTop += Math.sign(delta) * Math.min(Math.abs(delta), 24)
        },
      }, body, dragOver ? h('div', { className: 'dshStk_dropmask' }, '松手，放进表情包库') : null),
      h('div', { className: 'dshStk_foot' },
        busy !== '' ? h('div', { className: 'dshStk_busy' }, busy) : null,
        notice ? h('div', { className: notice.kind === 'err' ? 'dshStk_err' : 'dshStk_ok' }, notice.text) : null,
        undo ? h('div', { className: 'dshStk_undo' },
          h('span', null, '已删掉「' + undo.name + '」'),
          h('button', { type: 'button', className: 'dshStk_undobtn', onClick: 撤回 }, '撤销')) : null,
        h('div', { className: 'dshStk_tip' }, phase !== 'plain'
          ? '等这一轮发完再发…'
          : sort === 'manual'
            ? '手动排：按住一张图拖到别的位置（置顶的固定在最前，取消置顶后才能拖）；单击放进输入框（配字一起发），双击只发这张'
            : '单击：放进输入框，接着打字一起发；双击：只发这张；点左上角小图钉移到最前/取消置顶')),
      h('input', {
        ref: fileRef,
        type: 'file',
        multiple: true,
        accept: 'image/png,image/jpeg,image/webp,image/gif',
        style: { display: 'none' },
        onChange: (e) => {
          const fs = e.target.files
          const copy = fs ? Array.from(fs) : []
          try { e.target.value = '' } catch {}
          uploadFiles(copy)
        },
      }),
      ctxMenu ? h('div', {
        className: 'dshStk_ctxmenu',
        style: { left: ctxMenu.x + 'px', top: ctxMenu.y + 'px' },
        role: 'menu',
      },
      ctxMenu.item ? h('button', {
        type: 'button',
        className: 'dshStk_ctxitem',
        role: 'menuitem',
        onClick: () => {
          const it = ctxMenu.item
          setCtxMenu(null)
          切换置顶(it)
        },
      }, ctxMenu.item.pinned ? '取消置顶（还回原位）' : '移到最前（置顶）') : null,
      h('button', { type: 'button', className: 'dshStk_ctxitem', role: 'menuitem', onClick: 右键粘贴 }, '粘贴图片到表情包库')) : null) : null

      const portal = panelEl && ReactDOM && typeof ReactDOM.createPortal === 'function'
        ? ReactDOM.createPortal(panelEl, document.body)
        : panelEl

      return h(React.Fragment, null,
        h('button', {
          ref: btnRef,
          type: 'button',
          className: 'dshStk_btn',
          title: '表情包库',
          'aria-label': '表情包库',
          'aria-expanded': open ? 'true' : 'false',
          onMouseDown: (e) => { e.preventDefault() },
          onClick: toggle,
        }, h(StickerIcon)),
        portal)
    }

/* ── 求 Star 小弹窗（2026-12-20）────────────────────────────────────
       · 第一次成功用后弹一次整张仓鼠底图卡片（无实底，淡暗渐变 + 描边阴影保字清楚）
       · 按钮：去 Star / 知道了，不再提醒 / ×；点任一后写入 localStorage，以后不再弹
       · 多个插件同时触发时用 window.__dshStarCards 排队，避免两张卡片叠在一起
    ─────────────────────────────────────────────────────────────────── */
    const STAR_ID = 'dsh-sticker'
    const STAR_REPO = 'https://github.com/linstarrain/dsh-sticker'
    const STAR_KEY = 'dsh-star-prompt:v1:' + STAR_ID
    const STAR_SHARED_KEY = 'dsh-star-prompt:v1:shared'
    const STAR_GRACE_MS = 2500
    const STAR_START_AT = Date.now()
    let starShownThisSession = false

    function starAlreadyDone() {
      try {
        if (localStorage.getItem(STAR_KEY) || localStorage.getItem(STAR_SHARED_KEY)) return true
        // 兼容旧版：几个插件任意一个点过「不再提醒 / × / 去 Star」后，全部共用同一份不再提醒状态
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i)
          if (k && k.indexOf('dsh-star-prompt:v1:') === 0 && k !== STAR_SHARED_KEY && localStorage.getItem(k)) {
            try { localStorage.setItem(STAR_SHARED_KEY, localStorage.getItem(k)) } catch {}
            return true
          }
        }
        return false
      } catch { return false }
    }
    // 2026-12-24：卡片一亮就算「已经提过」，刷新 / 重启也不会再弹（点过按钮再覆写成 done）
    function starMarkShown() {
      try { if (!localStorage.getItem(STAR_KEY)) localStorage.setItem(STAR_KEY, JSON.stringify({ shown: true, at: new Date().toISOString() })) } catch {}
    }
    function starMarkDone(choice) {
      const data = JSON.stringify({ done: true, choice: choice, at: new Date().toISOString() })
      try {
        localStorage.setItem(STAR_KEY, data)
        localStorage.setItem(STAR_SHARED_KEY, data)
        window.dispatchEvent(new CustomEvent('dsh-star-prompt-done', { detail: { id: STAR_ID, choice: choice } }))
      } catch {}
      if (STAR_ID === 'dsh-sticker') {
        try { postJSON('/star', { action: choice === 'star' ? 'star' : 'dismiss' }) } catch {}
      }
    }
    function installStarCss() {
      if (typeof document === 'undefined') return
      if (!document.getElementById('dsh-star-prompt-style')) {
        const s = document.createElement('style')
        s.id = 'dsh-star-prompt-style'
        s.dataset.plugin = 'dsh-star-prompt'
        s.textContent = [
          '.dshStar_card{position:fixed!important;right:22px!important;bottom:96px!important;z-index:2147483647!important;box-sizing:border-box!important;width:400px!important;max-width:calc(100vw - 28px)!important;aspect-ratio:1440 / 1066!important;max-height:calc(100vh - 116px)!important;padding:16px!important;border-radius:16px!important;background:transparent!important;background-color:transparent!important;display:flex!important;flex-direction:column!important;justify-content:flex-end!important;overflow:hidden!important;color:#ffffff!important;border:1px solid rgba(255,255,255,.5)!important;box-shadow:0 14px 38px rgba(0,0,0,.42)!important;backdrop-filter:none!important;opacity:1!important;filter:none!important;text-shadow:none!important;font-family:inherit!important;font-size:14px!important;line-height:1.5!important;text-align:left!important;pointer-events:auto!important;visibility:visible!important;transform:none!important;}',
          '.dshStar_card *{box-sizing:border-box!important;text-shadow:none!important;font-family:inherit!important;}',
          '.dshStar_top{display:flex;align-items:flex-start;gap:8px;margin-bottom:4px;}',
          '.dshStar_title{margin:0;flex:1;color:#ffffff!important;font-size:15px!important;font-weight:800!important;line-height:1.45!important;letter-spacing:.1px;text-shadow:0 1px 2px rgba(0,0,0,.95),0 0 5px rgba(0,0,0,.9),0 0 12px rgba(0,0,0,.7)!important;-webkit-text-stroke:.25px rgba(0,0,0,.35);paint-order:stroke fill;}',
          '.dshStar_x{flex:0 0 auto;width:25px!important;height:25px!important;margin:-2px -3px 0 0!important;padding:0!important;border:1px solid rgba(255,255,255,.65)!important;border-radius:8px!important;background:rgba(12,14,22,.7)!important;color:#ffffff!important;font-size:16px!important;line-height:21px!important;cursor:pointer;text-align:center;text-shadow:0 1px 2px rgba(0,0,0,.8)!important;box-shadow:0 2px 8px rgba(0,0,0,.35)!important;}',
          '.dshStar_text{margin:0 0 6px!important;color:#fbfcff!important;font-size:13px!important;font-weight:600!important;line-height:1.5!important;text-shadow:0 1px 2px rgba(0,0,0,.95),0 0 6px rgba(0,0,0,.85)!important;}',
          '.dshStar_repo{display:inline-block;align-self:flex-start;margin:0 0 9px!important;padding:1px 7px!important;border-radius:6px!important;background:rgba(8,10,16,.45)!important;color:#f4f8ff!important;font-size:12px!important;font-weight:600!important;text-decoration:none!important;word-break:break-all;text-shadow:0 1px 2px rgba(0,0,0,.9)!important;}',
          '.dshStar_actions{display:flex;align-items:center;gap:9px;flex-wrap:wrap;width:100%;}',
          '.dshStar_go,.dshStar_ok{display:inline-flex;align-items:center;justify-content:center;min-height:38px!important;padding:8px 15px!important;border-radius:10px!important;font-size:14px!important;font-weight:800!important;line-height:1.2!important;text-decoration:none!important;cursor:pointer;text-shadow:none!important;white-space:nowrap!important;box-sizing:border-box!important;}',
          '.dshStar_go{background:#f6c453!important;color:#18140b!important;border:1px solid #ffe08a!important;box-shadow:0 3px 10px rgba(0,0,0,.35)!important;}',
          '.dshStar_ok{flex:1 1 auto!important;background:#ffffff!important;color:#141a2e!important;border:2px solid #9fd4ff!important;box-shadow:0 4px 14px rgba(0,0,0,.45)!important;}',
        ].join('\n')
        document.head.appendChild(s)
      }
      // 2026-12-20 补单：整张卡片用仓鼠大脸底图铺满（按原图 1440×1066 比例、不裁掉整只仓鼠），
      // 只在文字下方垫一层淡暗渐变 + 描边阴影，不再用 #17181d 实底挡住下半截。
      // 单独一张 style（带插件 id），避免三个插件共用基础样式时后加载的把底图冲掉。
      const bgId = 'dsh-star-prompt-bg-' + STAR_ID
      if (document.getElementById(bgId)) return
      let bgUrl = API + '/star-bg'
      try { bgUrl = new URL(API + '/star-bg', document.baseURI).href } catch {}
      const scope = '.dshStar_card[data-star-id="' + STAR_ID + '"]'
      const bg = document.createElement('style')
      bg.id = bgId
      bg.dataset.plugin = 'dsh-star-prompt'
      bg.textContent = [
        scope + '{width:400px!important;max-width:calc(100vw - 28px)!important;aspect-ratio:1440 / 1066!important;max-height:calc(100vh - 116px)!important;padding:16px!important;display:flex!important;flex-direction:column!important;justify-content:flex-end!important;background:transparent!important;background-color:transparent!important;background-image:linear-gradient(180deg,rgba(8,9,15,0) 0%,rgba(8,9,15,0) 47%,rgba(8,9,15,.18) 60%,rgba(8,9,15,.42) 74%,rgba(8,9,15,.62) 87%,rgba(8,9,15,.72) 100%),url("' + bgUrl + '")!important;background-size:100% 100%,cover!important;background-position:center,center center!important;background-repeat:no-repeat!important;border:1px solid rgba(255,255,255,.5)!important;border-radius:16px!important;box-shadow:0 14px 38px rgba(0,0,0,.42)!important;overflow:hidden!important;}',
        scope + ' .dshStar_title{color:#ffffff!important;font-size:15px!important;font-weight:800!important;line-height:1.45!important;letter-spacing:.1px;text-shadow:0 1px 2px rgba(0,0,0,.95),0 0 5px rgba(0,0,0,.9),0 0 12px rgba(0,0,0,.7)!important;-webkit-text-stroke:.25px rgba(0,0,0,.35);paint-order:stroke fill;}',
        scope + ' .dshStar_x{width:25px!important;height:25px!important;margin:-2px -3px 0 0!important;border:1px solid rgba(255,255,255,.65)!important;border-radius:8px!important;background:rgba(12,14,22,.7)!important;color:#ffffff!important;font-size:16px!important;line-height:21px!important;text-shadow:0 1px 2px rgba(0,0,0,.8)!important;box-shadow:0 2px 8px rgba(0,0,0,.35)!important;}',
        scope + ' .dshStar_text{color:#fbfcff!important;font-size:13px!important;font-weight:600!important;line-height:1.5!important;margin:0 0 6px!important;text-shadow:0 1px 2px rgba(0,0,0,.95),0 0 6px rgba(0,0,0,.85)!important;}',
        scope + ' .dshStar_repo{align-self:flex-start!important;margin:0 0 9px!important;padding:1px 7px!important;border-radius:6px!important;background:rgba(8,10,16,.45)!important;color:#f4f8ff!important;font-size:12px!important;font-weight:600!important;text-decoration:none!important;text-shadow:0 1px 2px rgba(0,0,0,.9)!important;}',
        scope + ' .dshStar_go{background:#f6c453!important;color:#18140b!important;border:1px solid #ffe08a!important;font-weight:700!important;box-shadow:0 3px 10px rgba(0,0,0,.35)!important;}',
        scope + ' .dshStar_ok{flex:1 1 auto!important;background:#ffffff!important;color:#141a2e!important;border:2px solid #9fd4ff!important;font-weight:800!important;box-shadow:0 4px 14px rgba(0,0,0,.45)!important;}',
      ].join('\n')
      document.head.appendChild(bg)
    }

    function starQueueNext() {
      const q = window.__dshStarCards
      if (!q) return
      const next = q.list.shift()
      if (next) { q.active = true; setTimeout(next, 60) } else { q.active = false }
    }
    function showStarCard() {
      if (typeof document === 'undefined') return
      const run = () => {
        if (starAlreadyDone()) { starQueueNext(); return }
        installStarCss()
        try {
          const old = document.querySelector('.dshStar_card[data-star-id="' + STAR_ID + '"]')
          if (old) old.remove()
        } catch {}
        const card = document.createElement('div')
        card.className = 'dshStar_card'
        card.dataset.starId = STAR_ID
        card.setAttribute('role', 'dialog')
        card.setAttribute('aria-label', '给 ' + STAR_ID + ' 点个 Star')
        const top = document.createElement('div'); top.className = 'dshStar_top'
        const title = document.createElement('div'); title.className = 'dshStar_title'; title.textContent = '觉得好用的话，去 GitHub 点个 Star 吧 ⭐'
        const x = document.createElement('button'); x.type = 'button'; x.className = 'dshStar_x'; x.setAttribute('aria-label', '知道了，不再提醒'); x.title = '知道了，不再提醒'; x.textContent = '×'
        top.appendChild(title); top.appendChild(x)
        const text = document.createElement('div'); text.className = 'dshStar_text'; text.textContent = '用着顺手的话，给个小 Star 就算支持啦～'
        const repo = document.createElement('a'); repo.className = 'dshStar_repo'; repo.href = STAR_REPO; repo.target = '_blank'; repo.rel = 'noopener noreferrer'; repo.textContent = STAR_REPO.replace('https://', '')
        const actions = document.createElement('div'); actions.className = 'dshStar_actions'
        const go = document.createElement('a'); go.className = 'dshStar_go'; go.href = STAR_REPO; go.target = '_blank'; go.rel = 'noopener noreferrer'; go.textContent = '去 Star'
        const ok = document.createElement('button'); ok.type = 'button'; ok.className = 'dshStar_ok'; ok.textContent = '知道了，不再提醒'
        actions.appendChild(go); actions.appendChild(ok)
        card.appendChild(top); card.appendChild(text); card.appendChild(repo); card.appendChild(actions)
        document.body.appendChild(card)
        let closed = false
        const close = (choice, delay) => {
          if (closed) return
          closed = true
          starMarkDone(choice)
          try { if (typeof 停Star轮询 === 'function') 停Star轮询() } catch {}
          const remove = () => {
            try { card.remove() } catch {}
            starQueueNext()
          }
          if (delay) setTimeout(remove, delay); else remove()
        }
        x.addEventListener('click', () => close('dismiss', 0))
        ok.addEventListener('click', () => close('dismiss', 0))
        go.addEventListener('click', () => close('star', 120))
      }
      const q = window.__dshStarCards || (window.__dshStarCards = { active: false, list: [] })
      if (q.active) { q.list.push(run); return }
      q.active = true
      run()
    }
    function maybeStarCard(force) {
      try {
        if (starShownThisSession || starAlreadyDone()) return
        if (!force && Date.now() - STAR_START_AT < STAR_GRACE_MS) return
        starShownThisSession = true
        starMarkShown()
        showStarCard()
      } catch {}
    }

    let starPollTimer = null
    function 停Star轮询() {
      if (starPollTimer !== null) {
        try { clearInterval(starPollTimer) } catch {}
        starPollTimer = null
      }
    }
    async function 查Star待弹() {
      try {
        if (typeof document !== 'undefined' && document.hidden) return
        if (starAlreadyDone()) { 停Star轮询(); return }
        const r = await fetch(API + '/star', { credentials: 'same-origin', cache: 'no-store' })
        const p = await r.json().catch(() => undefined)
        if (p && p.ok === true && p.pending === true) {
          try { await postJSON('/star', { action: 'seen' }) } catch {}
          maybeStarCard(true)
        }
      } catch {}
    }
    function 启动Star轮询() {
      try {
        if (starAlreadyDone()) return
        停Star轮询()
        starPollTimer = setInterval(查Star待弹, 5000)
        if (starPollTimer && typeof starPollTimer.unref === 'function') starPollTimer.unref()
        查Star待弹()
      } catch {}
    }

    function apply(ctx) {
      installCss()
      启动Star轮询()
      registerUserTextRule(ctx)
      try {
        ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
          name: 'conversation.input.right',
          id: 'sticker',
          order: 20,
          registrant: PLUGIN_ID,
        }, StickerButton))
      } catch (e) {
        try { console.warn('[dsh-sticker] 注册表情包按钮失败：', e) } catch {}
      }
      try {
        ctx.slots.inject('conversation.user.text.node', () => ctx.slots.register({
          name: 'conversation.user.text.node',
          key: 'sticker',
          priority: 100,
          registrant: PLUGIN_ID,
        }, StickerUserImage))
      } catch (e) {
        try { console.warn('[dsh-sticker] 注册表情包消息渲染失败：', e) } catch {}
      }
    }

    const inject = ['slots']

    exports.apply = apply
    exports.inject = inject
    return module.exports
  },
})