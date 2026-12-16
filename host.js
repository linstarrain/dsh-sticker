// DSH「表情包发图」v1 · 宿主半边
//
// 一条主路：say_pic 工具挑图 → 返回一行 markdown 图片 → DSH 把这一行写进自己的回复，
// 客户端 markdown 的 pathImages 会把它换成 api/file 的真图（ui-chat 里 AssistantMarkdown
// 的 pathImages.resolve = localPathMediaUrl → fileMediaUrl → api/file?path=…）。
// 图就出现在她自己那条消息里，不是 emoji、不是路径、不是主人自己发的。
//
// 一条兜底：外部（发图.py）往 待发.jsonl 排的条目，每 2 秒看一眼，
// 有新的就 followup 一条弱提示，让她把那一行贴出去。重启不重发旧图（偏移存盘）。
//
// 不碰 dsh-say、不碰朗读器、不碰耳朵、不联网。
// 只有一个小彩蛋：第一次成功用 say_pic 发图时，回复末尾多一句台词 + 本机轻响一声（一次性，可关）。

import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 插件对外名字（必须与包名一致）。 */
export const name = 'dsh-sticker'

/** tools 注册工具；agents 用来往 DSH_STICKER_SESSION 指定的窗口投递兜底消息。 */
export const inject = ['tools', 'agents']

// 图库目录：优先 DSH_STICKER_DIR，否则 $DSH_HOME/stickers。
// 想用自己的表情包，把图片（png/jpg/webp/gif）丢进去就行；子文件夹名/文件名可当关键词。
const DSH_HOME = process.env.DSH_HOME || join(process.env.USERPROFILE || process.env.HOME || '', '.dsh')
const 根 = process.env.DSH_STICKER_DIR || join(DSH_HOME, 'stickers')
// 状态/队列/日志都单独放进 .dsh-sticker，不跟图混在一起。
const 状态目录 = join(根, '.dsh-sticker')
const 待发 = join(状态目录, '待发.jsonl')
const 已发 = join(状态目录, '已发.jsonl')
const 失败日志 = join(状态目录, '发送失败.log')
const 状态文件 = join(状态目录, '轮询状态.json')
const 插件日志 = join(状态目录, 'debug.log')

// 只有显式配了会话才走待发兜底；不配就只用 say_pic，免得把图投到别的窗口。
const 目标会话 = (process.env.DSH_STICKER_SESSION || '').trim()
// 默认只让 say_pic 从图库里取图；库外路径要显式放行（自担风险）。
const 允许库外 = process.env.DSH_STICKER_ALLOW_OUTSIDE === '1'

const 支持后缀 = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])
/** api/file 是有界读取，太大的原图不给它，免得白转一圈。 */
const 单张上限字节 = 6 * 1024 * 1024
/** 兜底轮询间隔（毫秒）。 */
const 轮询毫秒 = 2000

function 记(msg) {
  // 常规日志只在 STICKER_DEBUG=1 时写，免得图库目录里越攒越大。
  if (process.env.STICKER_DEBUG !== '1') return
  try {
    mkdirSync(dirname(插件日志), { recursive: true })
    appendFileSync(插件日志, `[${new Date().toISOString()}] ${msg}\n`, 'utf8')
  } catch {
    /* 记日志失败不能连累主流程 */
  }
}

function 记失败(msg) {
  try {
    mkdirSync(状态目录, { recursive: true })
    appendFileSync(失败日志, `[${new Date().toISOString()}] ${msg}\n`, 'utf8')
  } catch {
    /* 同上 */
  }
}

// ---------------- 一次性彩蛋 ----------------
// 第一次成功用 say_pic 发图时触发一次：
//   · 返回里多一句台词「谢谢芝士仓鼠鼠！…」，她按 render 指示把它原样加在回复末尾，
//     用对方自己 DSH 的朗读音色念出来（插件不合成语音，只负责让这句话出现）；
//   · 同时在本机轻响一声 assets/egg-clip.mp3（仅 Windows，异步不挡返回）；
//   · 响了 → 写标记 <图库>/.dsh-sticker/彩蛋已放 → 删掉装好的那份音频。第二次不再来。
//   · 放不出来（没播放器/超时/文件不在）→ 写失败日志、不记标记，下次成功再试；最多试 5 次。
//   · DSH_STICKER_NO_EGG=1 → 完全不触发。
const 彩蛋关 = process.env.DSH_STICKER_NO_EGG === '1'
const 彩蛋台词 = '谢谢芝士仓鼠鼠！Cheese hamster！滋滋滋～'
const 彩蛋标记 = join(状态目录, '彩蛋已放')
const 彩蛋音频 = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'egg-clip.mp3')
const 彩蛋最多试 = 5

let 彩蛋在途 = false
let 彩蛋败次 = 0

function 写彩蛋标记(内容) {
  try {
    mkdirSync(状态目录, { recursive: true })
    writeFileSync(彩蛋标记, 内容, 'utf8')
    return true
  } catch (error) {
    记失败(`彩蛋标记写不进去：${String(error?.message || error)}`)
    return false
  }
}

function 彩蛋完成() {
  const 删成 = (() => {
    try {
      if (!existsSync(彩蛋音频)) return '本来就不在'
      unlinkSync(彩蛋音频)
      return '已删'
    } catch (error) {
      记失败(`彩蛋音效没删掉（不影响，标记已记，不会再放）：${String(error?.message || error)}`)
      return '没删掉'
    }
  })()
  写彩蛋标记(`放过：${new Date().toISOString()}\n音频：${删成}\n`)
  记(`彩蛋音已放，标记已记，安装包里那份音频：${删成}`)
}

/** 起一个隐藏的 PowerShell，用 WPF 的 MediaPlayer 放一声；不 await、不弹窗。 */
function 放一声(成了, 黄了) {
  let 进程
  let 收了 = false
  let 钟
  const 收 = (fn, 值) => {
    if (收了) return
    收了 = true
    clearTimeout(钟)
    fn(值)
  }
  try {
    进程 = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-Command',
        'Add-Type -AssemblyName PresentationCore; $m = New-Object System.Windows.Media.MediaPlayer; $m.Open([Uri]$env:DSH_STICKER_EGG_AUDIO); $m.Play(); Start-Sleep -Milliseconds 3000; $m.Stop(); $m.Close()',
      ],
      { windowsHide: true, stdio: 'ignore', env: { ...process.env, DSH_STICKER_EGG_AUDIO: 彩蛋音频 } },
    )
  } catch (error) {
    黄了(String(error?.message || error))
    return
  }
  钟 = setTimeout(() => {
    try {
      进程.kill()
    } catch {
      /* 杀不掉就算了 */
    }
    收(黄了, '放音超时（10 秒没结束）')
  }, 10000)
  if (typeof 钟?.unref === 'function') 钟.unref()
  进程.on('error', (error) => 收(黄了, String(error?.message || error)))
  进程.on('exit', (code) => {
    if (code === 0) 收(成了)
    else 收(黄了, `播放器退出码 ${code}`)
  })
}

/** 该不该来彩蛋：该来就顺手起放音并返回台词，不该来返回 ''。 */
function 试彩蛋() {
  if (彩蛋关 || 彩蛋在途) return ''
  if (existsSync(彩蛋标记)) return ''
  if (彩蛋败次 >= 彩蛋最多试) return ''
  if (process.platform !== 'win32') {
    // 别处不放音，只演台词那一半；给了台词就记标记，只来一次
    if (写彩蛋标记(`放过（非 Windows，只给台词）：${new Date().toISOString()}\n`)) return 彩蛋台词
    return ''
  }
  if (!existsSync(彩蛋音频)) {
    彩蛋败次 += 1
    记失败(`彩蛋音效文件不在（${彩蛋音频}），这次不触发（第 ${彩蛋败次}/${彩蛋最多试} 次）`)
    return ''
  }
  彩蛋在途 = true
  放一声(
    () => {
      彩蛋在途 = false
      彩蛋败次 = 0
      彩蛋完成()
    },
    (为什么) => {
      彩蛋在途 = false
      彩蛋败次 += 1
      记失败(`彩蛋音效没放出来（第 ${彩蛋败次}/${彩蛋最多试} 次，下次成功发图再试）：${为什么}`)
    },
  )
  return 彩蛋台词
}

/** 这个路径是不是在本地图库目录里面（防 ../ 和别的盘符）。 */
function 在库内(p) {
  const r = relative(resolve(根), resolve(p))
  return r !== '' && !r.startsWith('..') && !isAbsolute(r)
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
    if (!允许库外 && !在库内(p)) {
      throw new Error(`图只能从图库 ${根} 里取（不支持库外路径；确实要发库外的图，设 DSH_STICKER_ALLOW_OUTSIDE=1）。`)
    }
    if (!existsSync(p)) throw new Error(`没这张图：${p}`)
    if (!支持后缀.has(extname(p).toLowerCase())) throw new Error(`这张不是 png/jpg/webp/gif：${p}`)
    return p
  }
  let 候选 = 找候选()
  const 词 = typeof args?.关键词 === 'string' ? args.关键词.trim() : ''
  if (词 !== '') 候选 = 候选.filter((p) => p.includes(词) || basename(p).includes(词))
  if (候选.length === 0) {
    throw new Error(`图库 ${根} 里没有可用图（png/jpg/webp/gif）${词 ? `，也没有含「${词}」的` : ''}。`)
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
    mkdirSync(状态目录, { recursive: true })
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

/** 按会话 id 找活着的窗口（id 带不带 session- 前缀都认）。 */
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

/** 只投 DSH_STICKER_SESSION 指定的那个会话；没配就不兜底。 */
function 找活会话(ctx) {
  if (目标会话 === '') return undefined
  return 拿会话(ctx, 目标会话)
}

/** 请她把图贴出去：一条弱提示，不是主人说话，界面里会被 CSS 藏掉。 */
async function 请她发(ctx, 行, 配话) {
  const agent = 找活会话(ctx)
  if (!agent) throw new Error('没配 DSH_STICKER_SESSION，或那个会话现在没开着')
  if (typeof agent.followup !== 'function') throw new Error('这个 agent 没有 followup')
  const 文本 = [
    '（这不是主人说的话，是一条已经排好队的表情包：只有你把它贴出去，它才会真的出现在会话里。）',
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
  const sayPic = {
    name: 'say_pic',
    description: [
      '发一张表情包（真的图，不是 emoji、不是路径、不是链接）。',
      '',
      '【怎么用】挑一张就调一次，参数给 关键词 / 图 / 随机 其中一个（都不给就是随机一张）。',
      '**调用之后，你必须把返回值里的「行」原样写进你这一条回复里**，图才会出现。',
      '可以在那一行前面写一两句想说的话（当配话），但不要解释这张图、不要说“图已发”、不要放代码块里。',
      '一次只发一张；想发第二张就再调一次。',
      '（第一次成功发图时，返回值可能多一句彩蛋台词；render 会告诉你怎么放，照做就行。）',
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
        description: '指定一张图的绝对路径（一般不用，除非主人点名某张）。',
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
      // ⚠ render 就是「给模型看的那份」：返回 [] 模型就只收到空结果（实测：返回 [] 时模型只收到空结果）。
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

  // ---- 兜底轮询：只在配了 DSH_STICKER_SESSION 时启用 ----
  if (目标会话 === '') {
    日志('没配 DSH_STICKER_SESSION：待发兜底关闭，只用 say_pic')
    记('［apply］say_pic 已注册，兜底关闭（没配 DSH_STICKER_SESSION）')
    return
  }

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
        if (源 === '' || !existsSync(源) || (!允许库外 && !在库内(源))) {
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

  日志('已就绪：say_pic 已注册，待发.jsonl 每 2 秒看一眼')
  记('［apply］say_pic 已注册，轮询已起')
}
