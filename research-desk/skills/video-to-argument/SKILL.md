---
name: video-to-argument
description: 把一个视频（YouTube/B站/抖音/TikTok 等）转成可引用的论点卡，而不是逐字稿。当用户发来视频链接说"这个讲得好，学一下"，或需要从讲座/教程/技术分享里提炼可复用的主张和操作步骤时使用。
---

# 视频 → 论点卡

产出不是逐字稿。逐字稿是原材料，论点卡才是资产。

## 五个动作

1. **拿内容**（降级链，每级失败记录原因）：
   平台字幕（manual/auto 区分）→ yt-dlp（可选）→ 本地 faster-whisper ASR（配置开启且 Python/模型就绪）→ 明确无转录。
   `rd_retrieve(mode=media, mediaKind=audio, url=...)` 可用本机 yt-dlp 复用专用工作浏览器登录态下载音频；`rd_video(op=pack, url=...)` 在无字幕且 `asr=faster-whisper` 时离线转写。
   只有词级时间戳齐全且未截断时才写 `word`；部分/截断降级为 `segment` 并标 `asr-transcript-truncated`。低置信段/词有标记，中文同音字/专名/数字仍要人核。
   永远不要因为拿不到字幕而编时间戳。

2. **检查覆盖面**：字幕/转录最大 `tEnd` / 视频时长 < 0.6 时标 `captionPartial`——部分字幕不等于完整转录；同时看 `truncated/wordsTruncated/timestampPrecision`，不要把截断的片段当完整证据。

3. **章节化采样**：优先平台章节，其次语义转折/场景切换。不要等间隔抽帧——20 分钟视频每 30 秒抽一次是 40 帧同一个人的脸。

4. **画面必须是论据**：每帧产出一句"它证明了什么"（`proves`：演示步骤/数据图/代码/结果对比/界面状态），只引用返回的真实 `framePath`。产不出的帧丢掉（skipped 留 `skipReason`），不进 supports。工具调用记录的 `provesBy` 是 `model`，不是 `human`；人签仍走 `/sign`。
   质量门禁：整帧 std 与中心区域 std 都过低（黑屏、幻灯片）的帧不收。

5. **写成论点卡**：`claim`（一句话可证伪）+ `supports`（timestamp passage + frameRefs）+ `steps` + `prerequisites` + `credibilityFlags`。无转录时不产 claim/supports。
   用 `rd_video(op=pack)` 产出；入账时 passage 用 `timestamp` 定位符（`tStart`/`tEnd`）与 `frameRefs`。

## 值不值得学

有具体操作、有演示、有失败案例 → 值得。只讲概念、全是形容词 → 不值得，5 分钟就够，不必转录。
关键区分：视频的价值在"别人怎么做的细节"，不在"别人怎么想的结论"。

## 红线

不编造时间戳。不把演示数据当实测数据。不转录就不产论点卡。不绕登录墙/验证码/付费墙。
