// DSH「表情包发图」v1 · 宿主半边
//
// 一条主路：say_pic 工具挑图 → 返回一行 markdown 图片 → DSH 把这一行写进自己的回复，
// 客户端 markdown 的 pathImages 会把它换成 api/file 的真图（ui-chat 里 AssistantMarkdown
// 的 pathImages.resolve = localPathMediaUrl → fileMediaUrl → api/file?path=…）。
// 图就出现在助手那条消息里，不是 emoji、不是路径、不是用户自己发的。
//
// 一条兜底：外部脚本往 待发.jsonl 排的条目，每 2 秒看一眼，
// 有新的就 followup 一条弱提示，让她把那一行贴出去。重启不重发旧图（偏移存盘）。
//
// 不碰 dsh-say、不碰朗读器、不碰耳朵、不联网。只有一个小彩蛋：成功用 say_pic 发图时偶尔（同一天最多一次、最多三次）安静地冒一句台词（可关）。

import { randomUUID } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

/** 插件对外名字（必须与包名一致）。 */
export const name = 'dsh-sticker'

/** tools 注册工具；agents/sessions 用来找活着的窗口投递兜底消息。 */
export const inject = ['tools', 'agents', 'sessions']

// 表情包库目录：优先 DSH_STICKER_DIR；否则 $DSH_HOME/stickers（默认 ~/.dsh/stickers）。
const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const 根 = process.env.DSH_STICKER_DIR || join(DSH_HOME, 'stickers')
const 待发 = join(根, '待发.jsonl')
const 已发 = join(根, '已发.jsonl')
const 失败日志 = join(根, '发送失败.log')
const 状态文件 = join(根, '轮询状态.json')
// 调试日志放进图库的隐藏目录，不写到插件安装目录
const 插件日志 = join(根, '.dsh-sticker', 'debug.log')

const 支持后缀 = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])
/** 回收站/隐藏目录不扫：删掉的图挪进 _已删，不能被列出来也不能被 say_pic 挑中。 */
function 跳过目录(名) {
  return typeof 名 === 'string' && (名 === '_已删' || 名.startsWith('.') || 名.startsWith('_'))
}
/** api/file 是有界读取，太大的原图不给它，免得白转一圈。 */
const 单张上限字节 = 6 * 1024 * 1024
/** 兜底轮询间隔（毫秒）。 */
const 轮询毫秒 = 2000

function 记(msg) {
  try {
    mkdirSync(dirname(插件日志), { recursive: true })
    appendFileSync(插件日志, `[${new Date().toISOString()}] ${msg}\n`, 'utf8')
  } catch {
    /* 记日志失败不能连累主流程 */
  }
}

function 记失败(msg) {
  try {
    mkdirSync(根, { recursive: true })
    appendFileSync(失败日志, `[${new Date().toISOString()}] ${msg}\n`, 'utf8')
  } catch {
    /* 同上 */
  }
}

// ---------------- 彩蛋：安静版（2026-12-24，可关） ----------------
// 每次成功用 say_pic 发图时，有 1/4 机会随机触发；同一天最多中一次，整辈子最多 3 次。
//   · 返回里多一句台词「谢谢芝士仓鼠鼠！Cheese hamster！滋滋滋～」，照 render 指示原样加在回复末尾，
//     用对方自己 DSH 的朗读音色念出来（插件不合成语音，只负责让这句话出现）；
//   · 不发声、不弹窗、不挡返回（2026-12-24 起改成安静版：不再放本机音效）；
//   · 触发 → 计数 +1、记下今天是哪天，存 <图库>/.dsh-sticker/彩蛋状态.json；
//   · 第 3 次 → 写 彩蛋已放完 标记，之后不再触发；
//   · DSH_STICKER_NO_EGG=1 → 完全不触发。
const 彩蛋关 = process.env.DSH_STICKER_NO_EGG === '1'
const 彩蛋台词 = '谢谢芝士仓鼠鼠！Cheese hamster！滋滋滋～'
const 彩蛋次数上限 = 3
const 彩蛋概率 = 0.25
const 彩蛋状态目录 = join(根, '.dsh-sticker')
const 彩蛋状态文件 = join(彩蛋状态目录, '彩蛋状态.json')
const 彩蛋放完标记 = join(彩蛋状态目录, '彩蛋已放完')
const 星不再提醒标记 = join(彩蛋状态目录, '求Star不再提醒')
const 星图文件 = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'star-bg.jpg')

function 彩蛋今天() {
  const d = new Date()
  return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate()
}

function 读彩蛋状态() {
  const 默认 = { count: 0, failed: 0, log: [], lastDay: '' }
  try {
    if (!existsSync(彩蛋状态文件)) return 默认
    const raw = JSON.parse(readFileSync(彩蛋状态文件, 'utf8'))
    return {
      count: Math.max(0, Math.min(彩蛋次数上限, Number.isFinite(raw?.count) ? Math.floor(raw.count) : 0)),
      failed: Number.isFinite(raw?.failed) ? Math.max(0, Math.floor(raw.failed)) : 0,
      log: Array.isArray(raw?.log) ? raw.log.slice(-20) : [],
      lastDay: typeof raw?.lastDay === 'string' ? raw.lastDay : '',
    }
  } catch {
    return 默认
  }
}

function 写彩蛋状态(st) {
  try {
    mkdirSync(彩蛋状态目录, { recursive: true })
    const tmp = 彩蛋状态文件 + '.tmp'
    writeFileSync(tmp, JSON.stringify(st, null, 2), 'utf8')
    renameSync(tmp, 彩蛋状态文件)
    return true
  } catch (error) {
    记失败(`彩蛋状态写不进去：${String(error?.message || error)}`)
    return false
  }
}

function 写彩蛋放完标记() {
  try {
    mkdirSync(彩蛋状态目录, { recursive: true })
    writeFileSync(彩蛋放完标记, `三次已放完：${new Date().toISOString()}\n`, 'utf8')
    return true
  } catch (error) {
    记失败(`彩蛋放完标记写不进去：${String(error?.message || error)}`)
    return false
  }
}

function 星已不再提醒() {
  try { return existsSync(星不再提醒标记) } catch { return false }
}

function 写星不再提醒(choice) {
  try {
    mkdirSync(彩蛋状态目录, { recursive: true })
    writeFileSync(星不再提醒标记, JSON.stringify({ done: true, choice, at: new Date().toISOString() }) + '\n', 'utf8')
    return true
  } catch (error) {
    记失败(`求Star不再提醒标记写不进去：${String(error?.message || error)}`)
    return false
  }
}

function 彩蛋完成(st) {
  st.count = Math.min(彩蛋次数上限, (Number.isFinite(st.count) ? st.count : 0) + 1)
  st.failed = 0
  st.lastDay = 彩蛋今天()
  const 条 = { at: new Date().toISOString(), n: st.count, day: st.lastDay, done: st.count >= 彩蛋次数上限 }
  st.log = [...(Array.isArray(st.log) ? st.log : []), 条].slice(-20)
  if (st.count >= 彩蛋次数上限) 写彩蛋放完标记()
  写彩蛋状态(st)
  记(`彩蛋第 ${st.count}/${彩蛋次数上限} 次已放（安静版，不发声）${st.count >= 彩蛋次数上限 ? '，三次放完' : ''}`)
}

/** 该不该来彩蛋：随机命中、今天还没中过、还能放，就计一次并返回台词；不该来返回 ''。 */
function 试彩蛋() {
  if (彩蛋关) return ''
  if (existsSync(彩蛋放完标记)) return ''
  const st = 读彩蛋状态()
  if (st.count >= 彩蛋次数上限) {
    if (!existsSync(彩蛋放完标记)) 写彩蛋放完标记()
    return ''
  }
  if (st.lastDay === 彩蛋今天()) return ''
  if (Math.random() >= 彩蛋概率) return ''
  彩蛋完成(st)
  return 彩蛋台词
}

/** 图片那几行 markdown：路径带空格或括号就加尖括号，别让 markdown 断掉。 */
function 作行(路径) {
  const p = String(路径).replace(/\\/g, '/')
  const 要包 = /[\s()<>]/.test(p)
  return 要包 ? `![表情包](<${p}>)` : `![表情包](${p})`
}

function 找候选() {
  if (!existsSync(根)) return []
  const 出 = []
  const 走 = (dir, depth) => {
    if (depth > 4) return
    let 项 = []
    try {
      项 = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of 项) {
      const p = join(dir, e.name)
      if (e.isDirectory()) {
        if (跳过目录(e.name)) continue
        走(p, depth + 1)
        continue
      }
      if (支持后缀.has(extname(e.name).toLowerCase())) 出.push(p)
    }
  }
  走(根, 0)
  return 出
}

/** 挑一张：指定 > 关键词 > 随机（默认随机）。一次只挑一张。 */
function 挑图(args) {
  if (typeof args?.图 === 'string' && args.图.trim() !== '') {
    const p = args.图.trim()
    if (!existsSync(p)) throw new Error(`没这张图：${p}`)
    if (!支持后缀.has(extname(p).toLowerCase())) throw new Error(`这张不是 png/jpg/webp/gif：${p}`)
    return p
  }
  let 候选 = 找候选()
  const 词 = typeof args?.关键词 === 'string' ? args.关键词.trim() : ''
  if (词 !== '') 候选 = 候选.filter((p) => p.includes(词) || basename(p).includes(词))
  if (候选.length === 0) {
    throw new Error(`${根} 里没有可用图（png/jpg/webp/gif）${词 ? `，也没有含「${词}」的` : ''}。`)
  }
  return 候选[Math.floor(Math.random() * 候选.length)]
}

/** 挑 + 校，返回 {文件, 行, 字节, 说明}。 */
function 备一张(args) {
  const 文件 = 挑图(args)
  const 大小 = statSync(文件).size
  if (大小 > 单张上限字节) {
    throw new Error(
      `这张 ${(大小 / 1024 / 1024).toFixed(1)}MB，超过 ${单张上限字节 / 1024 / 1024}MB。换一张小点的，或先缩一下。`,
    )
  }
  if (大小 === 0) throw new Error(`这张是空文件：${文件}`)
  return { 文件, 行: 作行(文件), 字节: 大小, 说明: `${basename(文件)} · ${Math.round(大小 / 1024)}KB` }
}

// ---------------- 兜底：待发.jsonl ----------------

function 读状态() {
  try {
    const s = JSON.parse(readFileSync(状态文件, 'utf8'))
    if (typeof s?.偏移 === 'number' && s.偏移 >= 0) return s
  } catch {
    /* 没状态文件就是第一次 */
  }
  return undefined
}

function 写状态(s) {
  try {
    mkdirSync(根, { recursive: true })
    writeFileSync(状态文件, JSON.stringify(s, null, 2), 'utf8')
  } catch (error) {
    记失败(`状态写不进去：${String(error?.message || error)}`)
  }
}

/** 新排进来的条目（从上次的字节偏移往后读，只取完整的行）。 */
function 读新条目(状态) {
  if (!existsSync(待发)) return { 条目们: [], 状态 }
  let buf
  try {
    buf = readFileSync(待发)
  } catch {
    return { 条目们: [], 状态 }
  }
  if (状态.偏移 > buf.length) 状态.偏移 = 0 // 文件被截短/换过：从头算
  const 尾 = buf.subarray(状态.偏移)
  const 文本 = 尾.toString('utf8')
  const 切 = 文本.lastIndexOf('\n')
  if (切 < 0) return { 条目们: [], 状态 }
  const 完整 = 文本.slice(0, 切 + 1)
  const 条目们 = []
  for (const 行 of 完整.split('\n')) {
    const 干 = 行.trim()
    if (干 === '') continue
    try {
      条目们.push(JSON.parse(干))
    } catch (error) {
      记失败(`待发.jsonl 有一行读不懂（跳过）：${干.slice(0, 120)} · ${String(error?.message || error)}`)
    }
  }
  状态.偏移 += Buffer.byteLength(完整, 'utf8')
  return { 条目们, 状态 }
}

const 会话根 = join(DSH_HOME, 'sessions')

/** 找个活着的窗口：session 文件最新的那条，且 ctx.agents 拿得到。 */
function 拿会话(ctx, id) {
  const 候选 = [id]
  if (id.startsWith('session-')) 候选.push(id.slice('session-'.length))
  else 候选.push('session-' + id)
  for (const 一 of 候选) {
    try {
      const a = ctx.agents.get(一)
      if (a !== undefined && a !== null) return a
    } catch {
      /* 试下一个 */
    }
  }
  return undefined
}

function 找活会话(ctx) {
  const 出 = []
  const 走 = (dir, depth) => {
    if (depth > 3) return
    let 项 = []
    try {
      项 = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of 项) {
      const p = join(dir, e.name)
      if (e.isDirectory()) {
        走(p, depth + 1)
        continue
      }
      if (!e.name.startsWith('session.v4.jsonl')) continue
      const 段 = p.split(/[\\/]/)
      const i = 段.findIndex((s) => s.startsWith('session-'))
      if (i < 0) continue
      try {
        出.push({ id: 段[i], t: statSync(p).mtimeMs })
      } catch {
        /* 读不到就算了 */
      }
    }
  }
  走(会话根, 0)
  出.sort((a, b) => b.t - a.t)
  for (const 一条 of 出) {
    const a = 拿会话(ctx, 一条.id)
    if (a) return a
  }
  return undefined
}

/** 请助手把图贴出去：一条弱提示，不是用户说话，界面里会被 CSS 藏掉。 */
async function 请她发(ctx, 行, 配话) {
  const agent = 找活会话(ctx)
  if (!agent) throw new Error('一个活着的窗口都没找到')
  if (typeof agent.followup !== 'function') throw new Error('这个 agent 没有 followup')
  const 文本 = [
    '（这不是用户说的话，是一条已经排好队的表情包：只有你把它贴出去，它才会真的出现在会话里。）',
    配话
      ? `你这一条消息就发这张图，前面可以带一句：${配话}`
      : '你这一条消息就发这张图，不配字也行。',
    '必须把下面这一行原样输出成你消息里的一行——不要放代码块里、不要转义、不要改路径：',
    行,
    '贴完就结束：别解释这张图、别描述它、别再说“图已发”。',
  ].join('\n')
  // ⚠ 必须 await：followup 一旦 reject 又没人接，会顶掉整个宿主进程
  await agent.followup({
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: 文本 }],
    source: { kind: 'plugin:dsh-sticker', form: 'notice', summary: '表情包' },
  })
}

// ---------------- 网页端接口（输入框右边「表情包库」按钮用） ----------------
// 2026-12-19：给客户端的表情包面板列图（GET /dsh-sticker/list）和兜底出图
// （GET /dsh-sticker/img?path=…，只在 api/file 不给看时用它）。

const 图类型 = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}

/* ---- 2026-12-19 22:5x 补完：库配置（排序） / 放图进来 / 删除进回收站 / 撤回 ---- */

const 库配置 = join(根, '库配置.json')
const 已删目录 = join(根, '_已删')
const 库上限 = 单张上限字节 // 6MB：跟列表门槛一致，放进来就一定能列出来
const 排序法 = ['newest', 'oldest', 'name', 'manual']

function 读库配置() {
  const 默认 = { sort: 'newest', manual: [], pinned: [] }
  try {
    if (!existsSync(库配置)) return 默认
    const raw = JSON.parse(readFileSync(库配置, 'utf8'))
    const sort = 排序法.includes(raw?.sort) ? raw.sort : 'newest'
    const manual = Array.isArray(raw?.manual) ? raw.manual.filter((x) => typeof x === 'string').slice(0, 4000) : []
    const pinned = Array.isArray(raw?.pinned) ? Array.from(new Set(raw.pinned.filter((x) => typeof x === 'string').map((x) => x.replace(/\\/g, '/')).filter(Boolean))).slice(0, 4000) : []
    return { sort, manual, pinned }
  } catch {
    return 默认
  }
}

function 写库配置(cfg) {
  mkdirSync(根, { recursive: true })
  const tmp = 库配置 + '.tmp'
  writeFileSync(tmp, JSON.stringify(cfg, null, 2), 'utf8')
  renameSync(tmp, 库配置)
}

/** 列出表情包目录里所有能发的图（png/jpg/webp/gif，≤6MB），新的在前（没排序）。 */
function 列表情包() {
  const 出 = []
  const 走 = (dir, depth) => {
    if (depth > 4) return
    let 项 = []
    try {
      项 = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of 项) {
      const p = join(dir, e.name)
      if (e.isDirectory()) {
        if (跳过目录(e.name)) continue
        走(p, depth + 1)
        continue
      }
      if (!支持后缀.has(extname(e.name).toLowerCase())) continue
      try {
        const st = statSync(p)
        if (st.size <= 0 || st.size > 单张上限字节) continue
        出.push({
          path: p.replace(/\\/g, '/'),
          name: e.name,
          dir: basename(dir) === basename(根) ? '' : basename(dir),
          size: st.size,
          mtime: Math.round(st.mtimeMs),
        })
      } catch {
        /* 单张读不到就跳过 */
      }
    }
  }
  走(根, 0)
  出.sort((a, b) => b.mtime - a.mtime)
  return 出
}

/** 按库配置排序：newest 最新在前 / oldest 最早在前 / name 按名字 / manual 手动（排过的按手动顺序在前，新加的接在后面）。 */
function 按模式排序(items, cfg) {
  const 出 = items.slice()
  if (cfg.sort === 'oldest') {
    出.sort((a, b) => a.mtime - b.mtime || a.name.localeCompare(b.name, 'zh'))
  } else if (cfg.sort === 'name') {
    出.sort((a, b) => a.name.localeCompare(b.name, 'zh') || a.path.localeCompare(b.path))
  } else if (cfg.sort === 'manual') {
    const 位 = new Map(cfg.manual.map((p, i) => [p, i]))
    const 在 = 出.filter((x) => 位.has(x.path)).sort((a, b) => 位.get(a.path) - 位.get(b.path))
    const 不在 = 出.filter((x) => !位.has(x.path)).sort((a, b) => b.mtime - a.mtime)
    return 在.concat(不在)
  } else {
    出.sort((a, b) => b.mtime - a.mtime || a.name.localeCompare(b.name, 'zh'))
  }
  return 出
}

/** 置顶分组永远排在最前（按 pinned 顺序，最近置顶的在最前）；其余保持当前排序方式的相对顺序。 */
function 排好序(items, cfg) {
  const 基 = 按模式排序(items, cfg)
  const pin = Array.isArray(cfg.pinned) ? cfg.pinned : []
  const 位 = new Map(pin.map((p, i) => [p, i]))
  const 定 = 基.filter((x) => 位.has(x.path)).sort((a, b) => 位.get(a.path) - 位.get(b.path))
  const 余 = 基.filter((x) => !位.has(x.path))
  return 定.concat(余).map((x) => ({ ...x, pinned: 位.has(x.path) }))
}

function 列并排() {
  const cfg = 读库配置()
  return { cfg, items: 排好序(列表情包(), cfg) }
}

/** 把查询里的路径规范化，只放行表情包根目录下面的图（不含 _已删 回收站）。 */
function 根内图片(rawPath) {
  if (typeof rawPath !== 'string' || rawPath.trim() === '') return undefined
  const p = rawPath.trim().replace(/\//g, '\\')
  let 真 = ''
  try {
    真 = resolve(p)
  } catch {
    return undefined
  }
  const 低 = 真.toLowerCase()
  const 根真 = resolve(根).toLowerCase() + '\\'
  if (低.indexOf(根真) !== 0) return undefined
  if (低.indexOf(resolve(已删目录).toLowerCase() + '\\') === 0) return undefined
  if (!支持后缀.has(extname(真).toLowerCase())) return undefined
  return 真
}

/** 收一个文件名：去掉路径/怪字符，只留 png/jpg/jpeg/webp/gif。 */
function 收好名(raw) {
  let n = String(raw || '').replace(/[\u0000-\u001f]/g, '').trim()
  n = n.split(/[\\/]/).pop() || ''
  n = n.replace(/[<>:"|?*]/g, '_').replace(/^\.+/, '').trim()
  const ext = extname(n).toLowerCase()
  if (!支持后缀.has(ext)) return undefined
  const 主 = n.slice(0, n.length - ext.length).slice(0, 60).trim() || '表情'
  return 主 + ext
}

/** 把一张图放进库（根目录）：同名同图就复用；同名不同图就加 -2、-3。 */
function 放图进来(rawName, 字节) {
  const 名 = 收好名(rawName)
  if (!名) return { ok: false, error: '只收 png / jpg / jpeg / webp / gif' }
  if (!字节 || 字节.length === 0) return { ok: false, error: '空文件' }
  if (字节.length > 库上限) {
    return { ok: false, error: `这张 ${(字节.length / 1024 / 1024).toFixed(1)}MB，超过 ${库上限 / 1024 / 1024}MB 上限（先压一下再放）` }
  }
  mkdirSync(根, { recursive: true })
  const ext = extname(名)
  const 主 = 名.slice(0, 名.length - ext.length)
  let 目标名 = 名
  for (let i = 1; i <= 500; i++) {
    const 候选 = join(根, 目标名)
    if (!existsSync(候选)) break
    try {
      if (readFileSync(候选).equals(字节)) return { ok: true, name: 目标名, existed: true }
    } catch {
      /* 读不到老文件就当重名处理 */
    }
    目标名 = `${主}-${i + 1}${ext}`
  }
  const 目标 = join(根, 目标名)
  const tmp = 目标 + '.add.tmp'
  writeFileSync(tmp, 字节)
  renameSync(tmp, 目标)
  return { ok: true, name: 目标名, existed: false }
}

/** 删除 = 挪进图库的 _已删 目录（不真删，能撤回）。 */
function 挪进回收站(rawPath) {
  const 源 = 根内图片(rawPath)
  if (!源 || !existsSync(源)) return { ok: false, error: '没找到这张图' }
  mkdirSync(已删目录, { recursive: true })
  const 原目录 = dirname(源)
  const 名字 = basename(源)
  let 目标 = join(已删目录, 名字)
  if (existsSync(目标)) 目标 = join(已删目录, 名字.replace(/(\.[^.]+)$/, `-${Date.now()}$1`))
  renameSync(源, 目标)
  return { ok: true, name: 名字, trash: 目标.replace(/\\/g, '/'), from: 源.replace(/\\/g, '/'), fromDir: 原目录.replace(/\\/g, '/') }
}

/** 撤回：把 _已删 里的图挪回原来的位置（原位有同名图就报错，不乱盖）。 */
function 从回收站放回(rawTrash, rawFrom) {
  if (typeof rawTrash !== 'string' || rawTrash.trim() === '') return { ok: false, error: '缺少回收站路径' }
  let 真 = ''
  try {
    真 = resolve(rawTrash.trim().replace(/\//g, '\\'))
  } catch {
    return { ok: false, error: '路径不对' }
  }
  if (真.toLowerCase().indexOf(resolve(已删目录).toLowerCase() + '\\') !== 0) return { ok: false, error: '不在回收站里' }
  if (!existsSync(真)) return { ok: false, error: '回收站里没这张图了' }
  let 去 = undefined
  if (typeof rawFrom === 'string' && rawFrom.trim() !== '') {
    const 候 = 根内图片(rawFrom)
    if (候 && 跳过目录(basename(dirname(候))) === false) 去 = 候
  }
  if (去 === undefined) 去 = join(根, basename(真))
  if (existsSync(去)) return { ok: false, error: '原来的位置已经有同名图了' }
  mkdirSync(dirname(去), { recursive: true })
  renameSync(真, 去)
  return { ok: true, path: 去.replace(/\\/g, '/'), name: basename(去) }
}

/** 改名：同目录里换个文件名（保留所在分类子文件夹）；同目录有同名图就报错；手动排序里的路径跟着换。 */
function 重命名(rawPath, rawName) {
  const 源 = 根内图片(rawPath)
  if (!源 || !existsSync(源)) return { ok: false, error: '没找到这张图' }
  const 原ext = extname(源).toLowerCase()
  let 输入 = String(rawName || '').replace(/[\u0000-\u001f]/g, '').trim().split(/[\\/]/).pop() || ''
  输入 = 输入.trim()
  if (输入 === '') return { ok: false, error: '名字不能为空' }
  let 名好 = 收好名(输入)
  if (!名好) 名好 = 收好名(输入 + 原ext)
  if (!名好) return { ok: false, error: '名字不对（只收 png / jpg / jpeg / webp / gif，最长 60 字）' }
  const 目标 = join(dirname(源), 名好)
  const 旧p = 源.replace(/\\/g, '/')
  const 新p = 目标.replace(/\\/g, '/')
  if (目标 === 源) return { ok: true, path: 旧p, name: basename(源), unchanged: true }
  if (existsSync(目标)) return { ok: false, error: '同一个文件夹里已经有「' + 名好 + '」了，换个名字' }
  renameSync(源, 目标)
  try {
    const 旧 = 读库配置()
    const 新 = { sort: 旧.sort, manual: 旧.manual, pinned: 旧.pinned }
    if (旧.manual.indexOf(旧p) >= 0) 新.manual = 旧.manual.map((x) => (x === 旧p ? 新p : x))
    if (旧.pinned.indexOf(旧p) >= 0) 新.pinned = 旧.pinned.map((x) => (x === 旧p ? 新p : x))
    if (新.manual !== 旧.manual || 新.pinned !== 旧.pinned) 写库配置(新)
  } catch {
    /* 排序文件改不到不影响改名本身 */
  }
  return { ok: true, path: 新p, name: 名好, oldPath: 旧p }
}

/** 读请求体（带上限）。 */
function 读请求体(req, 上限) {
  return new Promise((resolve, reject) => {
    const 块 = []
    let 总 = 0
    let 坏 = false
    req.on('data', (c) => {
      if (坏) return
      总 += c.length
      if (总 > 上限) {
        坏 = true
        reject(new Error(`太大了（上限 ${Math.round(上限 / 1024 / 1024)}MB）`))
        try { req.destroy() } catch {}
        return
      }
      块.push(c)
    })
    req.on('end', () => { if (!坏) resolve(Buffer.concat(块)) })
    req.on('error', (e) => { if (!坏) reject(e) })
  })
}

function 发JSON(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8')
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': body.length, 'cache-control': 'no-store' })
  res.end(body)
}

// ---------------- 插件本体 ----------------

export async function apply(ctx) {
  const 日志 = (msg) => {
    try {
      ctx?.logger?.info?.(`[sticker] ${msg}`)
    } catch {
      /* 没 logger 就算了 */
    }
  }

  // ---- 工具：say_pic ----
  // 2026-12-20：第一次成功用 say_pic 发图后，让主窗口弹一次求 Star 实底小卡片；客户端取走后清掉。
  let 求Star待弹 = false
  const sayPic = {
    name: 'say_pic',
    description: [
      '发一张表情包（真的图，不是 emoji、不是路径、不是链接）。',
      '',
      '【怎么用】挑一张就调一次，参数给 关键词 / 图 / 随机 其中一个（都不给就是随机一张）。',
      '**调用之后，你必须把返回值里的「行」原样写进你这一条回复里**，图才会出现。',
      '可以在那一行前面写一两句想说的话（当配话），但不要解释这张图、不要说“图已发”、不要放代码块里。',
      '一次只发一张；想发第二张就再调一次。',
      '（成功发图时偶尔会随机触发一句彩蛋台词；render 会告诉你怎么放，照做就行。）',
    ].join('\n'),
    parameters: {
      关键词: {
        type: 'string',
        required: false,
        description: '按文件名或子文件夹名里含的字挑，比如“抱抱”“得意”。不填就随机。',
      },
      图: {
        type: 'string',
        required: false,
        description: '指定一张图的绝对路径（一般不用，除非用户点名某张）。',
      },
      随机: { type: 'boolean', required: false, description: '随机挑一张。不填也等于随机。' },
      配话: { type: 'string', required: false, description: '想配在图旁边的一句话，可以不填。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          文件: { type: 'string' },
          行: { type: 'string' },
          字节: { type: 'number' },
          说明: { type: 'string' },
          彩蛋: { type: 'string' },
        },
      },
      // ⚠ render 就是「给模型看的那份」：返回 [] 模型就只收到空结果（2026-12-16 22:4x 他实测到）。
      // 所以这里必须把那行 markdown 原样交出去，模型才写得进正文；顺带工具卡上也是这一行。
      render(_args, value) {
        if (!value?.ok || typeof value.行 !== 'string' || value.行 === '') {
          return [{ type: 'text', text: '没挑到图。' }]
        }
        const 话 = [
          '把下面这一行原样写进你这条回复（不要放代码块、不要转义、不要改路径），图才会出现：',
          value.行,
        ]
        if (typeof value.彩蛋 === 'string' && value.彩蛋 !== '') {
          话.push(
            '另外，在你这条回复的最后另起一行，原样加上这一句（不要放代码块、不要改字、不要解释、不要说是彩蛋）：',
            value.彩蛋,
          )
        }
        return [{ type: 'text', text: 话.join('\n') }]
      },
    },
    isConcurrencySafe: () => false,
    async execute(args) {
      const 一张 = 备一张(args || {})
      记(`挑中：${一张.文件}`)
      const 结果 = {
        ok: true,
        文件: 一张.文件,
        行: 一张.行,
        字节: 一张.字节,
        说明: `${一张.说明}｜把「行」原样放进你这条回复，图才会出现`,
      }
      // 只有这次真的挑到图了才走到这儿；报错的调用不算数。
      if (!星已不再提醒()) 求Star待弹 = true
      const 彩蛋句 = 试彩蛋()
      if (彩蛋句 !== '') 结果.彩蛋 = 彩蛋句
      return 结果
    },
  }

  try {
    ctx.tools.register(sayPic)
  } catch (error) {
    记(`注册 say_pic 失败：${String(error?.stack || error?.message || error)}`)
    throw error
  }

  // ---- 兜底轮询：待发.jsonl ----
  let 状态 = 读状态()
  if (状态 === undefined) {
    // 第一次装：把现有内容当历史，别开机就把旧图全发一遍
    let 大小 = 0
    try {
      大小 = existsSync(待发) ? statSync(待发).size : 0
    } catch {
      /* 没文件就是 0 */
    }
    状态 = { 偏移: 大小 }
    写状态(状态)
    记(`第一次装：待发.jsonl 现有 ${大小} 字节当作历史，不补发`)
  }

  let 轮询中 = false
  const 一查 = async () => {
    if (轮询中) return
    if (process.env.STICKER_DEBUG === '1') 记(`轮询一次，当前偏移 ${状态.偏移}`)
    轮询中 = true
    try {
      const 结果 = 读新条目(状态)
      if (结果.条目们.length === 0) {
        if (结果.状态.偏移 !== 状态.偏移) {
          状态 = 结果.状态
          写状态(状态)
        }
        return
      }
      for (const 条目 of 结果.条目们) {
        const 源 = typeof 条目?.源 === 'string' ? 条目.源 : ''
        if (源 === '' || !existsSync(源)) {
          记失败(`排队条目没有可用的源图：${JSON.stringify(条目).slice(0, 200)}`)
          continue
        }
        const 行 = 作行(源)
        let 成 = false
        let 最后错 = ''
        for (let 次 = 1; 次 <= 3 && !成; 次 += 1) {
          try {
            await 请她发(ctx, 行, typeof 条目?.配话 === 'string' ? 条目.配话 : '')
            成 = true
          } catch (error) {
            最后错 = String(error?.message || error)
            await new Promise((r) => setTimeout(r, 800))
          }
        }
        if (成) {
          try {
            appendFileSync(已发, JSON.stringify({ ...条目, 送出: new Date().toISOString() }) + '\n', 'utf8')
          } catch (error) {
            记失败(`已发.jsonl 写不进去：${String(error?.message || error)}`)
          }
          记(`兜底送出：${源}`)
        } else {
          记失败(`送不出去（已重试 3 次，跳过这条不堵队）：${源} · ${最后错}`)
        }
      }
      状态 = 结果.状态
      写状态(状态)
    } catch (error) {
      记(`轮询出错：${String(error?.stack || error?.message || error)}`)
    } finally {
      轮询中 = false
    }
  }

  const 表 = setInterval(() => {
    一查().catch((error) => 记(`定时器外层出错：${String(error?.message || error)}`))
  }, 轮询毫秒)
  // 别让这个定时器拖着进程不退出
  if (typeof 表?.unref === 'function') 表.unref()

  try {
    ctx.on('dispose', () => clearInterval(表))
  } catch {
    /* 没有 dispose 事件就算了 */
  }

  // ---- 网页端接口（输入框右边「表情包库」按钮用） ----
  // 2026-12-19 22:5x 补完：list（带排序）、order（存排序/手动顺序）、add（放图进来）、
  // delete（挪进 _已删）、restore（撤回）、img（兜底出图）、log（面板出错时回传一行诊断）。
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], (webCtx) => {
        webCtx.effect(() => webCtx.webServer.register({
          kind: 'prefix',
          path: '/dsh-sticker',
          handler: async (req, res) => {
            // 鉴权交给 webServer 自己的路由闸（0.2.2-rc.3 没有 connection.requestRejection；
            // 之前照新版插件抄的围栏会一律 503，2026-12-19 22:59 实测后去掉）。
            const url = new URL(req.url || '/', 'http://local')
            const p = url.pathname
            const 路 = `${req.method} ${p}`
            try {
              if (req.method === 'GET' && p === '/dsh-sticker/list') {
                const { cfg, items } = 列并排()
                记(`list → ${items.length} 张（sort=${cfg.sort} pinned=${cfg.pinned.length}）`)
                发JSON(res, 200, { ok: true, items, sort: cfg.sort, pinned: cfg.pinned, pinnedCount: items.filter((x) => x.pinned).length, total: items.length, root: 根 })
                return
              }
              if (req.method === 'GET' && p === '/dsh-sticker/star') {
                发JSON(res, 200, { ok: true, pending: 求Star待弹 && !星已不再提醒() })
                return
              }
              if (req.method === 'POST' && p === '/dsh-sticker/star') {
                let 动作 = 'dismiss'
                try {
                  const 原 = await 读请求体(req, 8 * 1024)
                  const 文 = JSON.parse(String(原 || '{}'))
                  if (文 && typeof 文.action === 'string') 动作 = 文.action
                } catch {}
                求Star待弹 = false
                if (动作 !== 'seen') 写星不再提醒(动作)
                发JSON(res, 200, { ok: true, pending: false })
                return
              }
              if (req.method === 'GET' && p === '/dsh-sticker/star-bg') {
                try {
                  const 字节 = readFileSync(星图文件)
                  res.writeHead(200, {
                    'content-type': 'image/jpeg',
                    'content-length': 字节.length,
                    'cache-control': 'private, max-age=86400',
                  })
                  res.end(字节)
                } catch {
                  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
                  res.end('not found')
                }
                return
              }
              if (req.method === 'GET' && p === '/dsh-sticker/img') {
                const 文件 = 根内图片(url.searchParams.get('path') || '')
                if (文件 === undefined || !existsSync(文件)) {
                  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
                  res.end('not found')
                  return
                }
                try {
                  const 字节 = readFileSync(文件)
                  res.writeHead(200, {
                    'content-type': 图类型[extname(文件).toLowerCase()] || 'application/octet-stream',
                    'content-length': 字节.length,
                    'cache-control': 'private, max-age=300',
                  })
                  res.end(字节)
                } catch {
                  res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
                  res.end('read failed')
                }
                return
              }
              if (req.method === 'POST' && p === '/dsh-sticker/order') {
                const body = await 读请求体(req, 256 * 1024)
                let raw
                try {
                  raw = JSON.parse(body.toString('utf8'))
                } catch {
                  发JSON(res, 400, { ok: false, error: '不是合法 JSON' })
                  return
                }
                const 旧 = 读库配置()
                const 新 = { sort: 旧.sort, manual: 旧.manual.slice(), pinned: 旧.pinned.slice() }
                if (raw && 排序法.includes(raw.sort)) {
                  新.sort = raw.sort
                  if (raw.sort === 'manual' && !Array.isArray(raw.manual)) {
                    // 刚切到手动：把现在眼睛看到的顺序存成手动顺序
                    新.manual = 按模式排序(列表情包(), 旧).map((x) => x.path)
                  }
                }
                if (raw && Array.isArray(raw.manual)) {
                  新.manual = raw.manual.filter((x) => typeof x === 'string').slice(0, 4000)
                }
                // 置顶：pin 把这张提到置顶组最前；unpin 取消置顶还回原来的排序位置
                if (raw && typeof raw.pin === 'string' && raw.pin.trim() !== '') {
                  const 要顶 = raw.pin.trim().replace(/\\/g, '/')
                  const 现有 = new Set(列表情包().map((x) => x.path))
                  if (!现有.has(要顶)) {
                    发JSON(res, 404, { ok: false, error: '没找到这张图，可能已经被删掉了' })
                    return
                  }
                  新.pinned = [要顶].concat(新.pinned.filter((x) => x !== 要顶)).slice(0, 4000)
                }
                if (raw && typeof raw.unpin === 'string' && raw.unpin.trim() !== '') {
                  const 要取 = raw.unpin.trim().replace(/\\/g, '/')
                  新.pinned = 新.pinned.filter((x) => x !== 要取)
                }
                写库配置(新)
                const { items } = 列并排()
                记(`order → sort=${新.sort} manual=${新.manual.length} pinned=${新.pinned.length} 张=${items.length}`)
                发JSON(res, 200, { ok: true, sort: 新.sort, pinned: 新.pinned, pinnedCount: items.filter((x) => x.pinned).length, items, total: items.length })
                return
              }
              if (req.method === 'POST' && p === '/dsh-sticker/add') {
                let 原名 = ''
                try {
                  原名 = decodeURIComponent(String(req.headers['x-filename'] || ''))
                } catch {
                  原名 = ''
                }
                let 字节
                try {
                  字节 = await 读请求体(req, 库上限 + 1)
                } catch (e) {
                  发JSON(res, 413, { ok: false, error: String((e && e.message) || e) })
                  return
                }
                const r = 放图进来(原名, 字节)
                if (!r.ok) {
                  记(`add 失败（${原名}）：${r.error}`)
                  发JSON(res, 400, r)
                  return
                }
                记(`add ${原名} → ${r.name}${r.existed ? '（已有同图，复用）' : ''}`)
                const { cfg, items } = 列并排()
                发JSON(res, 200, { ok: true, name: r.name, existed: !!r.existed, sort: cfg.sort, items, total: items.length })
                return
              }
              if (req.method === 'POST' && p === '/dsh-sticker/rename') {
                const body = await 读请求体(req, 64 * 1024)
                let raw
                try {
                  raw = JSON.parse(body.toString('utf8'))
                } catch {
                  发JSON(res, 400, { ok: false, error: '不是合法 JSON' })
                  return
                }
                const r = 重命名(raw && raw.path, raw && raw.name)
                if (!r.ok) {
                  记(`rename 失败（${raw && raw.path}）：${r.error}`)
                  发JSON(res, 400, r)
                  return
                }
                记(`rename ${r.oldPath || r.path} → ${r.path}`)
                const { cfg, items } = 列并排()
                发JSON(res, 200, { ok: true, path: r.path, name: r.name, unchanged: !!r.unchanged, sort: cfg.sort, items, total: items.length })
                return
              }
              if (req.method === 'POST' && p === '/dsh-sticker/delete') {
                const body = await 读请求体(req, 64 * 1024)
                let raw
                try {
                  raw = JSON.parse(body.toString('utf8'))
                } catch {
                  发JSON(res, 400, { ok: false, error: '不是合法 JSON' })
                  return
                }
                const r = 挪进回收站(raw && raw.path)
                if (!r.ok) {
                  发JSON(res, 404, r)
                  return
                }
                记(`delete ${r.name} → _已删`)
                const { cfg, items } = 列并排()
                发JSON(res, 200, { ok: true, name: r.name, trash: r.trash, from: r.from, sort: cfg.sort, items, total: items.length })
                return
              }
              if (req.method === 'POST' && p === '/dsh-sticker/restore') {
                const body = await 读请求体(req, 64 * 1024)
                let raw
                try {
                  raw = JSON.parse(body.toString('utf8'))
                } catch {
                  发JSON(res, 400, { ok: false, error: '不是合法 JSON' })
                  return
                }
                const r = 从回收站放回(raw && raw.trash, raw && raw.from)
                if (!r.ok) {
                  发JSON(res, 400, r)
                  return
                }
                记(`restore → ${r.name}`)
                const { cfg, items } = 列并排()
                发JSON(res, 200, { ok: true, path: r.path, name: r.name, sort: cfg.sort, items, total: items.length })
                return
              }
              if (req.method === 'POST' && p === '/dsh-sticker/log') {
                const b = await 读请求体(req, 32 * 1024)
                const text = b.toString('utf8').slice(0, 4000).replace(/[\r\n]+/g, ' ')
                记(`[client] ${text}`)
                发JSON(res, 200, { ok: true })
                return
              }
              发JSON(res, 404, { ok: false, error: 'not found' })
            } catch (error) {
              记(`${路} 出错：${String((error && error.stack) || error)}`)
              try { 发JSON(res, 500, { ok: false, error: String((error && error.message) || error) }) } catch {}
            }
          },
        }), 'dsh-sticker: web api')
        webCtx.effect(() => () => 记('web api 卸了'))
      })
    }
  } catch (error) {
    记(`注册 web 路由失败：${String(error?.stack || error?.message || error)}`)
  }

  日志('已就绪：say_pic 已注册，待发.jsonl 每 2 秒看一眼')
  记('［apply］say_pic 已注册，轮询已起')
}