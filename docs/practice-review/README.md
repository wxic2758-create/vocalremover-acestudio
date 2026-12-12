# TrackVocal 第二轮独立预览

**后续更新**　[首次分轨提速报告](speed/README.md) 与 [同口径验证记录](speed/timings.json) 对应目前的独立预览。下文保留第二轮历史记录，包含故障注入后的重试，不能作为正常首次耗时或优化基线。

[首页](https://trackvocal-practice-3eeea76a.wxic2758.workers.dev/) · [接唱邀请](https://trackvocal-practice-3eeea76a.wxic2758.workers.dev/pass-the-mic/#loud) · [真实样例和署名](https://trackvocal-practice-3eeea76a.wxic2758.workers.dev/about/#recording)

1. 首页直接点 Vocals、Backing、Original，听同一段真人演唱。Try mixer 打开预分轨样例，Choose audio 可选本地文件。
2. 在 A/B loop 里标记起止，推高或调低人声，Save cue 后导出 Export loop WAV。重开同曲并再次分轨，按 Restore 恢复，Forget 可删除。本机只记一个起止区间与音量组合，不保存文件、文件名或指纹，所以需要自己选回同一首歌。
3. 点 Start 3 rounds 听三轮。Pass the mic 可以换海报、复制链接或下载带 QR 的图片。朋友打开后直接练公开样例，之后可点 Practice with your own song。无需麦克风，完成代表三轮已播放，不会评分。

| 截图 | 桌面 | 手机 |
|---|---|---|
| 正式站改版前 | [1440](before-1440.png) | [390](before-390.png) |
| 本次预览 | [1440](home-1440.png) | [390](home-390.png) · [WebKit 短屏](webkit-390.png) |
| 混音与复练 | [1440](mixer-1440.png) | [390](mixer-390.png) · [320](mixer-320.png) |
| 邀请 | [分享弹窗](invite-1440.png) · [海报](poster-loud.png) | [接收](received-390.png) · [练习](rounds-390.png) · [完成](finish-390.png) · [再邀](invite-390.png) |

## 公开流程对照

- [Mubert Vocal Remover](https://mubert.com/render/tools/vocal-remover) 明确提供移除或提取人声，支持 MP4，未登录只能预听 30 秒。TrackVocal 让人先听三个声部，再选本地文件，支持范围内不登录也可下载整首双轨。暂不支持视频。
- [Moises 工作台](https://help.moises.ai/hc/en-us/articles/8472791352860-Welcome-to-Moises-Here-are-some-pointers-to-start-Web-Desktop) 有静音、独听和音量控制，[Sections](https://help.moises.ai/hc/en-us/articles/10138829000988-How-do-I-use-Sections) 支持自动识别乐段，文档说明此流程导出整曲。TrackVocal 手动设 A/B 后可以直接导出这一段，或用三轮递减人声练同一句。没有自动分段、变速、变调或歌词生成。
- [Vocal Remover](https://vocalremover.org/) 首屏用一个选文件按钮取得双轨。TrackVocal 同样保留明确入口，额外提供无需文件的三轨对比。以上为公开页面和帮助文档调研，未向竞品提交文件或比较算法质量。

## 可复核结果

- 本轮专用 Worker 版本 `8ef72ba1-d481-4956-8a57-e04c6d47cd9f`，只绑定静态资源，无正式域名、数据库或密钥。页面及响应均 noindex。登录、联系表单投递、统计在预览中隔离。主分支与正式站未修改，未建 PR。
- [验证记录](verification.txt) 包括 Chrome 公网实测、三张二维码解码、音频增益、导出复原、HTML 与单元测试。宽度 320、390、768、1024、1440 共 10 个页面无横向溢出。WebKit iPhone 13 模拟视口测试了试听、混音、循环、保存删除、邀请、换歌和取消。没有实机或向真人发送消息。系统分享取消、剪贴板拒绝与海报生成失败用浏览器注入故障验证。
- 音源为 [Ivan Chew](https://ccmixter.org/files/ramblinglibrarian/59906) 与 [Kara Square](https://ccmixter.org/files/mindmapthat/59841) 的 [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) 作品，剪辑、淡入淡出及分轨说明见 [署名文件](../../public/examples/credits.txt)。同一 MP3 当作用户文件在公网版本重新分离，两个 WAV 的 SHA-256 分别与上轮保留的制样原始分轨完全相同。不是分离质量评分。
- 12 秒 MP3 断网注入后重试，首次含模型约 126 秒，复跑约 49 秒。最终版本另测 4 秒 WAV，首次约 85 秒，复跑约 16 秒。6 个同源模型分片合计约 72.7 MB。时间依机器、网络和缓存变化，免模型试听与单轨循环无需下载。Chrome 实测 FLAC、M4A 也能分离。WebKit 模拟环境拒绝测试 AAC M4A，出现可换文件提示，换 WAV 后可加载和取消。单声道或立体声上限 5 分钟、80 MiB，本次未验证长曲极限或低内存真机。
- 本机正式模式构建确认原地址、Google 登录标记、统计配置与脚本范围仍在。未做真实 OAuth 或正式统计事件测试。草稿站点地图比线上基线多 Audio Looper、Pass the mic 和上一轮改为可索引的 How it works 页面。预览全部禁止索引，未向搜索引擎提交。保留原工作区的隐私说明补充，未改隐私、支付或统计配置。

复测命令为 `node --experimental-strip-types --test tests/*.test.mjs tests/practice.test.ts`、`npm run check:auth-locales` 和 `node_modules/.bin/tsc --noEmit`。预览使用独立的 `wrangler.practice-preview.toml` 与 `worker.practice-preview.mjs`。重新构建时要使用 preview 模式、`NEXT_PUBLIC_STUDIO_PREVIEW=1` 和本次预览 origin，并使用 `scripts/stage-studio-model.mjs` 校验分片，上传时排除 dist/dev、analytics 脚本和源码映射。
