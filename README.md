# dsh-sticker

给 [DSH（DeepSeek Harness）](https://github.com/deepseek-ai) 一个 `say_pic` 工具：**让她在会话里真的发一张图**——不是 emoji，不是路径，不是链接，就出现在她自己那条消息里。

> 状态：v0.1.0 早期版，在 Windows + DSH 0.3.0-rc.3 上开发、本地试跑过；最后一处 `render` 修复还在等重启复验。别的版本和系统没测过。
>
> 它靠的是 0.3.x 的内部渲染路径（`api/file`、markdown 的 `pathImages`），DSH 大版本升级后思路可能变。坏了别骂，来提个 issue。

## 它怎么做到“真图”

DSH 客户端渲染 markdown 时会把本地图片路径换成 `api/file` 的真图。所以插件不往会话里塞事件，只做三件事：

1. 从本地图库里挑一张图；
2. 校一下大小；
3. 返回一行 markdown，模型把它原样写进自己的回复，图就出来了。

看起来像她自己挑了张表情包发给你——就是。

## 装法

1. 把本仓库下载/克隆到任意位置，比如 `D:/tools/dsh-sticker`。
2. 打开你的 profile（`$DSH_HOME/profiles/<名字>/`），改 `package.json`：
   - `dependencies` 里加 `"dsh-sticker": "link:<插件的绝对路径>"`；
   - `dsh.profile.bundles` 数组里加 `"dsh-sticker"`。
3. 让 profile 的 `node_modules` 里真有一份 `dsh-sticker`（光写 `link:` 不一定装上）：
   - 在 profile 目录跑 `npm install`；或者
   - Windows 管理员 cmd：`mklink /J "node_modules\dsh-sticker" "<插件的绝对路径>"`。
4. **重启 DSH**（bundle 列表是启动时读的，热改不了）。

包里的 `cordis.patch.yml` 会在挂载时自己把插件挂上，**profile 的 `cordis.patch.yml` 里不用再手写一条**——同 id 写两遍会挂两次。只有想显式关掉或改配置时才写：

```yaml
- id: dsh-sticker
  name: dsh-sticker
  disabled: true
```

卸载：删掉 `package.json` 里加的两处和 `node_modules` 里的联接，重启。图库里的图不会被删。

## 图库放哪

默认是 `$DSH_HOME/stickers`（Windows 上就是 `%USERPROFILE%\.dsh\stickers`）。
想换地方，设环境变量 `DSH_STICKER_DIR`。

```
stickers/
  抱抱.png
  猫猫/
    得意.gif
    无语.jpg
```

- 支持 png / jpg / jpeg / webp / gif，单张不超过 6MB；
- **文件名和子文件夹名就是关键词**。`say_pic({关键词:"抱抱"})` 会在路径里找含“抱抱”的图；
- 不看图片内容——图里是什么，只有你看得见，命名起得准一点。

## 工具：`say_pic`

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `关键词` | string | 按路径里含的字挑，比如“抱抱”“得意” |
| `图` | string | 直接指定一张图的绝对路径，**但必须在图库目录里面** |
| `随机` | boolean | 随机挑一张（不填也等于随机） |
| `配话` | string | 想配在图旁边的一句话，可以不填 |

调用后，模型必须把返回值里的 `行` **原样**写进自己那条回复里（不要放代码块、不要转义），图才会出现。一次只发一张，想连发就多调几次。

**安全边界**：`图` 默认只认图库里的文件（`../` 和别的盘符会被挡）。确实要发库外的图，自己设 `DSH_STICKER_ALLOW_OUTSIDE=1`——那等于允许模型把你电脑上任何图片贴进会话，自己掂量。

## 兜底队列 `待发.jsonl`（可选，默认关）

给外部脚本用的：往 `$DSH_STICKER_DIR/.dsh-sticker/待发.jsonl` 追加一行一个 JSON：

```json
{"at":"2026-12-16 22:20:00","源":"D:/stickers/抱抱.png","配话":"抱抱你"}
```

插件每 2 秒看一眼，有新条目就 `followup` 一条弱提示让模型把图贴出去。状态、日志、`轮询状态.json`、`已发.jsonl`、`发送失败.log` 都在图库里的 `.dsh-sticker/` 目录下，不跟图混在一起。

**要显式配 `DSH_STICKER_SESSION=<会话 id>` 才会启用**；没配就不兜底，只留 `say_pic` 那条路——宁可不用，也不把图投错窗口。字节偏移存在 `轮询状态.json`，重启不会重发旧图；送不出去写 `发送失败.log`，不会悄悄吃掉。`源` 同样必须在图库目录里。

## 环境变量

| 变量 | 作用 | 默认 |
| --- | --- | --- |
| `DSH_HOME` | DSH 主目录 | `%USERPROFILE%\.dsh` |
| `DSH_STICKER_DIR` | 图库目录 | `$DSH_HOME/stickers` |
| `DSH_STICKER_SESSION` | 启用待发兜底并指定投递的会话 id | 空（不兜底） |
| `DSH_STICKER_ALLOW_OUTSIDE` | 设成 `1` 才允许 `say_pic` 用图库外的图 | 关 |
| `STICKER_DEBUG` | 设成 `1` 才写 `.dsh-sticker/debug.log` | 关 |
| `DSH_STICKER_NO_EGG` | 设成 `1` 关掉一次性彩蛋（见下） | 关 |

## 图从哪来

插件不读微信/QQ 的数据，**只认图库文件夹里的图**。想攒图：

- 自己截的、手机传过来的、公开授权/自己画的；
- **微信**：表情面板 → 收藏的表情 → 右键“另存为”，或者直接从面板/聊天窗口把图拖进图库文件夹；
- **QQ**：聊天里右键图片“另存为”，收藏表情同理。

**为什么不能自动扫**：微信 4.x 的本地表情库（`business/emoticon/Persist`）和聊天附件（`.dat`）是整块加密的，缩略图开头是一片相同的密文头，不是老版那种单字节 XOR；解密 key 只在客户端内存里。QQ 的图片也不落在 `Roaming\QQ`。所以没有靠谱的离线扫法，别走内存抓 key 那条路——跟版本强绑、有合规风险，也不该当“给别人的方法”。

## 共享表情库

还没做，是 v2 的想法：很多人往同一个库里添图，索引和图分开存、按标签分片、投稿自动去重去 EXIF、每个人本地留一层私藏。想聊这个先开 issue。

## 彩蛋（一次性，可关）

先说清楚：**第一次成功用 `say_pic` 发出图的时候，插件会搞一件事，然后就再也不搞了。**

- 她那一条回复的末尾会多一句台词——“谢谢芝士仓鼠鼠！Cheese hamster！滋滋滋～”。用**你自己 DSH 的朗读音色**念出来（插件只让这句话出现在回复里，发声走 DSH 自己的语音；没配语音就只是文字）；
- 同时在本机放一声约 2 秒的小音效（包里的 `assets/egg-clip.mp3`，只走系统自带播放器，不联网）。只有 Windows 放音，别的系统只留台词；
- 放完就记下“已放过”（`<图库>/.dsh-sticker/彩蛋已放`），并把装好的插件里那份音频文件删掉——不会响第二次，也不会去动别的任何文件；
- 没挑到图、路径被挡、音效放不出来：都不算数，不会响，写进 `.dsh-sticker/发送失败.log`，下次成功再试（最多试 5 次）；
- **不喜欢就关掉**：设环境变量 `DSH_STICKER_NO_EGG=1`，完全不触发（台词也不加）。

## 已知边界

- 不联网、不花 API 钱（只有走兜底那条才会让模型多跑一个回合）。平时不发声音；第一次成功发图时会放一声小彩蛋音（见上）。
- 图片只读不改，不往附件库写东西。
- 图必须在这台电脑的磁盘上——客户端读的是本地路径。
- 这张表只是 v0.1：共享库、按内容认图、搜索都还没有。想要什么开 issue 说。

## 许可

[MIT](./LICENSE)。随手用、随手改；改了想发回来，欢迎 PR。
