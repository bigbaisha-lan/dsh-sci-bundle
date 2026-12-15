#!/usr/bin/env python3
"""
Research Desk · 视频探测与素材提取引擎
============================================================================

## 这个脚本负责什么

给定一个视频链接，产出"可学习"的素材：

  1. **元数据**：标题、时长、UP 主、发布者、章节标记
  2. **字幕**：优先平台自带（人工字幕 > 自动字幕）
  3. **音频**：没有字幕时抽出来，交给上层做 ASR
  4. **关键帧**：按触发信号抽帧，每帧带时间戳

## 为什么把判断留在这一层

"哪一帧值得留"是最容易做错的决定。如果交给模型，它会把
每 30 秒抽一帧，然后大部分帧是同一个人的脸。

所以这里的策略是**信息密度优先**：

  - 有章节标记 → 每章取首帧（章节边界天然是论点边界）
  - 有字幕 → 字幕语义转折处（"但是""关键在于""第一步"）取帧
  - 都没有 → 场景切换检测（画面直方图跳变）

产出的每一帧都带 `reason`，说明它为什么被选中。人一看就知道
"这一帧是因为出现了一个图表"还是"只是时间到了"。

## 降级阶梯

    平台字幕 → 抽音频 → 只出元数据+关键帧（明确标注无转录）

任何一级失败就降级，不整条链报错。视频是波动输入，
报错等于不可用。

## 输出协议

与 figure.py / pdf_structure.py 一致：结果 JSON 打到最后一行。
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import traceback
from typing import Any

# Windows 默认 GBK 编码会让中文标题、表情符号直接崩掉
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except (AttributeError, ValueError):
    import io
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")


# ---------------------------------------------------------------------------
# 工具
# ---------------------------------------------------------------------------

def find_ffmpeg() -> str | None:
    """
    找一个可用的 ffmpeg。

    顺序：环境变量 → PATH → imageio-ffmpeg 自带的二进制。
    最后一条很关键：很多机器没有系统 ffmpeg，但装了 imageio-ffmpeg
    （pip 一行），它自带一个可用的静态二进制。
    """
    env = os.environ.get("RD_FFMPEG")
    if env and os.path.exists(env):
        return env

    from shutil import which
    found = which("ffmpeg")
    if found:
        return found

    try:
        import imageio_ffmpeg
        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and os.path.exists(exe):
            return exe
    except Exception:  # noqa: BLE001
        pass
    return None


def find_ytdlp():
    """
    导入 yt-dlp 的 python 模块。

    优先模块而不是命令行：模块方式不需要额外找可执行文件，
    也不受 PATH 影响。
    """
    try:
        import yt_dlp
        return yt_dlp
    except ImportError:
        return None


def run(cmd: list[str], timeout: int = 300) -> tuple[bool, str, str]:
    """跑一个外部命令，返回 (成功, stdout, stderr)。"""
    try:
        proc = subprocess.run(cmd, capture_output=True, timeout=timeout)
        return (
            proc.returncode == 0,
            proc.stdout.decode("utf-8", errors="replace"),
            proc.stderr.decode("utf-8", errors="replace")[-2000:],
        )
    except subprocess.TimeoutExpired:
        return False, "", f"命令超时（{timeout}s）"
    except FileNotFoundError:
        return False, "", f"命令不存在：{cmd[0]}"
    except Exception as error:  # noqa: BLE001
        return False, "", str(error)


# ---------------------------------------------------------------------------
# 字幕选择
# ---------------------------------------------------------------------------

# 语言优先级：中文 > 英文 > 其他。
# 不是"取第一个"——yt-dlp 返回的键顺序不稳定，且常把自动字幕排前面。
LANGUAGE_PRIORITY = ["zh-Hans", "zh-CN", "zh", "zh-Hant", "zh-TW", "en", "en-US", "en-GB"]


def pick_caption(tracks: dict[str, list[dict[str, Any]]]) -> tuple[str, dict[str, Any]] | None:
    """
    从字幕轨道里挑一条最合适的。

    优先按语言优先级；同一语言优先 vtt（带时间戳最规范）。
    """
    if not isinstance(tracks, dict) or not tracks:
        return None

    for lang in LANGUAGE_PRIORITY:
        if lang in tracks and tracks[lang]:
            formats = tracks[lang]
            # 优先 vtt，其次 json3，其次第一个
            for preferred in ("vtt", "json3", "srv3", "ttml"):
                for fmt in formats:
                    if fmt.get("ext") == preferred and fmt.get("url"):
                        return lang, fmt
            first = formats[0]
            if first.get("url"):
                return lang, first

    # 没有优先语言：取第一个有 url 的
    for lang, formats in tracks.items():
        for fmt in formats:
            if fmt.get("url"):
                return lang, fmt
    return None


def parse_vtt(text: str) -> list[dict[str, Any]]:
    """
    解析 WebVTT 字幕。

    只做必要的事：提取时间区间和文本，去掉样式标签与重复行。
    """
    cues: list[dict[str, Any]] = []
    # 时间行：00:00:01.000 --> 00:00:03.500
    TIME = re.compile(
        r"(\d{2}):(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[.,](\d{3})"
    )
    lines = text.split("\n")
    i = 0
    while i < len(lines):
        match = TIME.search(lines[i])
        if match is None:
            i += 1
            continue
        start = int(match.group(1)) * 3600 + int(match.group(2)) * 60 + int(match.group(3)) + int(match.group(4)) / 1000
        end = int(match.group(5)) * 3600 + int(match.group(6)) * 60 + int(match.group(7)) + int(match.group(8)) / 1000
        i += 1
        buf = []
        while i < len(lines) and lines[i].strip() != "":
            clean = re.sub(r"<[^>]+>", "", lines[i]).strip()
            if clean and not clean.startswith(("WEBVTT", "NOTE", "STYLE")):
                buf.append(clean)
            i += 1
        text_line = " ".join(buf).strip()
        if text_line:
            cues.append({"tStart": round(start, 2), "tEnd": round(end, 2), "text": text_line})

    # 合并重复/高度重叠的连续字幕（自动字幕常见）
    merged: list[dict[str, Any]] = []
    for cue in cues:
        if merged and cue["text"] == merged[-1]["text"]:
            merged[-1]["tEnd"] = cue["tEnd"]
            continue
        merged.append(cue)
    return merged


# ---------------------------------------------------------------------------
# 关键帧选择
# ---------------------------------------------------------------------------

# 语义转折信号：这些位置后面通常跟着一个新论点
TURN_MARKERS = re.compile(
    r"(但是|然而|所以|因此|关键是|注意|重点|第一步|第二步|接下来|最后|总之|换句话说|"
    r"however|but\s+the|therefore|key\s+point|note\s+that|first\s+step|next|finally)",
    re.IGNORECASE,
)

# 画面变化检测的采样
SCENE_SAMPLE_SECONDS = 3.0


def select_frame_times_from_subtitles(cues: list[dict[str, Any]], max_frames: int = 12) -> list[dict[str, Any]]:
    """
    从字幕里选帧时间。

    策略：
      1. 内容转折处（命中 TURN_MARKERS）必选
      2. 每段长字幕的开头选一个（保证覆盖）
      3. 不超过 max_frames，按"至少间隔 15 秒"去重

    返回 [{t, reason}]。
    """
    picks: list[dict[str, Any]] = []

    # 1) 转折点
    for cue in cues:
        if TURN_MARKERS.search(cue["text"]):
            picks.append({"t": cue["tStart"], "reason": f"语义转折：「{cue['text'][:40]}」"})

    # 2) 覆盖式采样：把时间轴分成 max_frames 段，每段取一个有实质内容的字幕起点
    if cues and len(picks) < max_frames:
        total = cues[-1]["tEnd"] or 1
        bucket = max(1.0, total / max_frames)
        for index in range(max_frames):
            lo = index * bucket
            hi = (index + 1) * bucket
            inside = [c for c in cues if lo <= c["tStart"] < hi and len(c["text"]) >= 8]
            if inside:
                picks.append({"t": inside[0]["tStart"], "reason": f"覆盖采样（第 {index + 1}/{max_frames} 段）"})

    # 3) 去重：同一秒只留一个，且间隔不小于 8 秒
    picks.sort(key=lambda p: p["t"])
    deduped: list[dict[str, Any]] = []
    for pick in picks:
        if deduped and pick["t"] - deduped[-1]["t"] < 8:
            continue
        deduped.append(pick)
    return deduped[:max_frames]


def detect_scene_changes(video_path: str, ffmpeg: str, max_frames: int = 12) -> list[dict[str, Any]]:
    """
    没有字幕时用场景切换检测。

    做法：用 ffmpeg 的 `select=gt(scene,T)` 滤镜输出场景分数。
    这是一个成熟稳定的封装，不需要自己算直方图。
    """
    ok, out, err = run([
        ffmpeg, "-i", video_path,
        "-vf", "select='gt(scene,0.3)',showinfo",
        "-f", "null", "-",
    ], timeout=300)

    # showinfo 把时间戳打到 stderr
    stamps = re.findall(r"pts_time:([\d.]+)", err + out)
    times = []
    for raw in stamps:
        try:
            seconds = float(raw)
        except ValueError:
            continue
        if times and seconds - times[-1] < 8:
            continue
        times.append(seconds)
    if not times:
        # 场景检测失败：退化成等间隔（明确标注）
        return [{"t": i * 30.0, "reason": "场景检测无结果，退化为等间隔采样"} for i in range(min(6, max_frames))]
    return [{"t": t, "reason": "场景切换"} for t in times[:max_frames]]


def frame_is_informative(path: str) -> tuple[bool, str]:
    """
    判断一帧有没有信息量。

    ## 为什么需要这一步

    实测：视频第一帧（t=0.0s）是**纯黑**，1600 字节，标准差 0。
    它被"章节起点"规则选中了，但放在论点卡里毫无意义。

    黑屏、白屏、纯色转场在视频里很常见，尤其在：
      - 视频开头（淡入前）
      - 章节之间（硬切到纯色卡）
      - 片尾

    判据用灰度标准差：一张有内容的画面，亮度分布必然有起伏。
    标准差 < 8 基本就是纯色。

    另外排掉"近乎纯白"（过曝/白底转场）。
    这两个判据都很保守——宁可漏掉一张正常的图，
    也不要把黑屏当成论据交给人看。
    """
    try:
        from PIL import Image
        import numpy as np
    except ImportError:
        # 没有 PIL 时不阻断，只是不做这层过滤
        return True, "未安装 Pillow，跳过画面质量检查"

    try:
        with Image.open(path) as image:
            gray = np.asarray(image.convert("L"), dtype=np.float32)
        std = float(gray.std())
        mean = float(gray.mean())
        if std < 8.0:
            return False, f"近乎纯色（标准差 {std:.1f}），可能是黑屏或转场"
        if mean > 246.0 and std < 20.0:
            return False, f"近乎纯白（均值 {mean:.0f}），可能是白底转场"
        return True, ""
    except Exception as error:  # noqa: BLE001
        return True, f"画面检查失败：{error}"


def grab_frames(video_path: str, ffmpeg: str, picks: list[dict[str, Any]], out_dir: str) -> list[dict[str, Any]]:
    """
    按时间点截帧，返回文件列表。

    对被判定为无信息量的帧，会**向后偏移一点重试一次**——
    这比直接丢弃好，因为常常只是刚好切在了转场那一瞬间。
    """
    os.makedirs(out_dir, exist_ok=True)
    frames: list[dict[str, Any]] = []
    index = 0

    for pick in picks:
        index += 1
        accepted = None
        last_reason = None

        # 最多试两个时间点：原位置，以及 +1.5 秒
        for offset in (0.0, 1.5, 3.0):
            target_t = pick["t"] + offset
            target = os.path.join(out_dir, f"frame-{index:02d}.jpg")
            ok, _out, err = run([
                ffmpeg, "-ss", f"{target_t:.2f}", "-i", video_path,
                "-frames:v", "1", "-q:v", "3", "-y", target,
            ], timeout=120)

            if not ok or not os.path.exists(target):
                last_reason = err[:120] or "截帧失败"
                continue

            informative, why = frame_is_informative(target)
            if informative:
                accepted = {
                    "file": target,
                    "t": round(target_t, 2),
                    "requestedAt": round(pick["t"], 2),
                    "reason": pick["reason"] if offset == 0 else f"{pick['reason']}（原位置画面无内容，后移 {offset}s）",
                    "bytes": os.path.getsize(target),
                }
                break

            last_reason = why
            # 这一帧没内容，删掉不要留下垃圾
            try:
                os.remove(target)
            except OSError:
                pass

        if accepted is not None:
            frames.append(accepted)
        else:
            # 重试后仍然没有可用画面：如实记录，不硬塞一张黑屏
            frames.append({
                "t": round(pick["t"], 2),
                "reason": pick["reason"],
                "skipped": True,
                "note": last_reason or "没有取得有信息量的画面",
            })

    return frames


# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------

def probe(url: str, workdir: str, options: dict[str, Any], yt_dlp, ffmpeg: str | None) -> dict[str, Any]:
    """探测元数据 + 字幕，必要时抽音频与关键帧。"""
    want_frames = bool(options.get("frames", True))
    max_frames = int(options.get("maxFrames", 12))
    want_audio = bool(options.get("audio", True))

    ydl_opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "socket_timeout": 30,
        # 不下载任何文件，只拿元数据
    }
    if os.environ.get("RD_COOKIES"):
        ydl_opts["cookiefile"] = os.environ["RD_COOKIES"]

    with_ydl = yt_dlp.YoutubeDL(ydl_opts)
    info = with_ydl.extract_info(url, download=False)

    meta = {
        "title": info.get("title"),
        "duration": info.get("duration"),
        "uploader": info.get("uploader") or info.get("channel"),
        "uploadDate": info.get("upload_date"),
        "webpageUrl": info.get("webpage_url") or url,
        "extractor": info.get("extractor_key"),
        "viewCount": info.get("view_count"),
        "chapters": info.get("chapters") or [],
    }

    # ---- 字幕 ----
    subtitle_tracks = info.get("subtitles") or {}
    auto_tracks = info.get("automatic_captions") or {}
    chosen = pick_caption(subtitle_tracks)
    is_auto = False
    if chosen is None:
        chosen = pick_caption(auto_tracks)
        is_auto = chosen is not None

    cues: list[dict[str, Any]] = []
    subtitle_note = None
    subtitle_lang = None
    if chosen is not None:
        subtitle_lang, fmt = chosen
        ok, text, err = fetch_text(fmt["url"])
        if ok:
            if fmt.get("ext") in ("vtt", "ttml") or "WEBVTT" in text[:200]:
                cues = parse_vtt(text)
            else:
                cues = []
                subtitle_note = f"字幕格式 {fmt.get('ext')} 暂不支持解析"
        else:
            subtitle_note = f"字幕下载失败：{err[:120]}"
    else:
        subtitle_note = "该视频没有可用字幕"

    # ---- 关键帧 ----
    #
    # 一个曾经写错的地方：最初"有字幕就跳过抽帧"，
    # 理由是想当然的"字幕已经够用了"。
    # 但论点卡的核心要求是**画面必须当论据**——
    # 没有帧，就只能产出逐字稿，而逐字稿恰恰是我们要避免的东西。
    #
    # 所以现在的规则是：只要调用方要帧，就一定设法拿到帧。
    # 有字幕时用字幕选时间点（更准），没字幕时用场景检测。
    frames: list[dict[str, Any]] = []
    transcript_available = len(cues) > 0
    frame_note = None

    if want_frames:
        if transcript_available:
            picks = select_frame_times_from_subtitles(cues, max_frames)
        else:
            picks = []

        # 有章节标记时把章节起点也加进来（章节边界就是论点边界）
        if meta["chapters"]:
            chapter_picks = [
                {"t": float(ch.get("start_time") or 0), "reason": f"章节：{ch.get('title', '')}"}
                for ch in meta["chapters"][:max_frames]
            ]
            picks = chapter_picks + picks

        # 去重后再截：章节与字幕选点可能重合
        picks.sort(key=lambda p: p["t"])
        deduped: list[dict[str, Any]] = []
        for pick in picks:
            if deduped and pick["t"] - deduped[-1]["t"] < 5:
                continue
            deduped.append(pick)
        picks = deduped[:max_frames]

        if ffmpeg is None:
            frame_note = "未找到 ffmpeg，无法抽帧（可 pip install imageio-ffmpeg）"
        else:
            video_path = download_lowres(url, workdir, ydl_opts, with_ydl)
            if video_path is None:
                frame_note = "视频下载失败，无法抽帧"
            else:
                if not picks:
                    # 既没字幕也没章节：用场景切换检测
                    picks = detect_scene_changes(video_path, ffmpeg, max_frames)
                frames = grab_frames(video_path, ffmpeg, picks, os.path.join(workdir, "frames"))
                if not frames:
                    frame_note = "抽帧没有产出可用的帧"

    # ---- 音频（供上层 ASR）----
    audio_path = None
    if want_audio and not transcript_available:
        audio_path = download_audio(url, workdir, ydl_opts)

    return {
        "ok": True,
        "url": url,
        "meta": meta,
        "transcript": {
            "available": transcript_available,
            "language": subtitle_lang,
            "automatic": is_auto,
            "cueCount": len(cues),
            "cues": cues,
            "note": subtitle_note,
        },
        "frames": frames,
        "framesNote": frame_note,
        "audio": audio_path,
        "degradation": (
            "ok" if (transcript_available and frames) else
            "frames-only" if frames else
            "transcript-only" if transcript_available else
            ("audio-extracted" if audio_path else "metadata-only")
        ),
    }


def fetch_text(url: str) -> tuple[bool, str, str]:
    """下载一个字幕文件。"""
    import urllib.request
    try:
        req = urllib.request.Request(url, headers={
            "User-Agent": "Mozilla/5.0 (compatible; ResearchDesk/0.1)",
        })
        with urllib.request.urlopen(req, timeout=45) as response:
            return True, response.read().decode("utf-8", errors="replace"), ""
    except Exception as error:  # noqa: BLE001
        return False, "", str(error)


def find_js_runtime() -> dict[str, Any] | None:
    """
    找一个 JavaScript runtime 给 yt-dlp 用。

    ## 这是一个真实的硬依赖，不是可选项

    yt-dlp 2024 之后的版本在解析 YouTube 时需要 JS 来还原播放器逻辑。
    没有它会出现两种症状，而且**都不明显**：

      1. 只能拿到 HLS 分片（protocol=m3u8_native），
         于是 `format: worst` 这类简单选择器全部报
         "Requested format is not available"
      2. 元数据和字幕照样能拿到，所以看起来"一切正常"，
         只有到下载那一步才炸

    这就是为什么"能取字幕"不等于"能抽帧"——实测踩过。

    本机通常已经有 Node（DSH 就依赖它），所以这里优先找 Node。
    """
    from shutil import which

    candidates = [
        ("node", os.environ.get("RD_NODE")),
        ("node", which("node")),
        ("node", r"C:\Program Files\nodejs\node.exe"),
        ("deno", which("deno")),
        ("deno", os.path.expanduser("~/.deno/bin/deno")),
    ]
    for name, exe in candidates:
        if exe and os.path.exists(exe):
            return {name: {"path": exe}}
    return None


def build_download_opts(base_opts: dict[str, Any]) -> dict[str, Any]:
    """
    构造下载选项。

    格式串用 `bv*[height<=H]+ba` 而不是 `worst`：
    YouTube 现在主要给分离的音视频流，`worst` 选不出合并格式。
    这个串在实测里对 YouTube 与 B 站都能用。
    """
    opts = {**base_opts}
    js = find_js_runtime()
    if js is not None:
        opts["js_runtimes"] = js
    opts["format"] = "bv*[height<=360]+ba/worstvideo*+worstaudio/worst"
    # 分离流必须合并，否则拿到两个文件而不是一个可 seek 的视频
    ffmpeg = find_ffmpeg()
    if ffmpeg is not None:
        opts["ffmpeg_location"] = ffmpeg
    opts["merge_output_format"] = "mp4"
    return opts


def download_lowres(url: str, workdir: str, base_opts: dict[str, Any], ydl) -> str | None:
    """
    下载最低清晰度的视频，只用于抽帧。

    为什么要下视频而不是直接用流：ffmpeg 随机 seek 需要可寻址的输入。
    360p 足以判断"这一帧是不是一张图表"，不必浪费带宽。
    """
    os.makedirs(workdir, exist_ok=True)
    target_tpl = os.path.join(workdir, "video.%(ext)s")
    opts = {
        **build_download_opts(base_opts),
        "skip_download": False,
        "outtmpl": target_tpl,
        "quiet": True,
        "no_warnings": True,
    }
    try:
        with ydl.__class__(opts) as downloader:
            downloader.download([url])
    except Exception:  # noqa: BLE001
        return None
    for name in sorted(os.listdir(workdir)):
        if name.startswith("video.") and not name.endswith((".part", ".ytdl")):
            return os.path.join(workdir, name)
    return None


def download_audio(url: str, workdir: str, base_opts: dict[str, Any]) -> str | None:
    """抽音频，交给上层 ASR。"""
    os.makedirs(workdir, exist_ok=True)
    target_tpl = os.path.join(workdir, "audio.%(ext)s")
    opts = {
        **base_opts,
        "skip_download": False,
        "format": "bestaudio/best",
        "outtmpl": target_tpl,
        "quiet": True,
        "no_warnings": True,
    }
    try:
        import yt_dlp as module
        with module.YoutubeDL(opts) as downloader:
            downloader.download([url])
    except Exception:  # noqa: BLE001
        return None
    for name in os.listdir(workdir):
        if name.startswith("audio.") and not name.endswith(".part"):
            return os.path.join(workdir, name)
    return None


def main() -> None:
    # 结果写到独立文件，而不是打 stdout。
    #
    # ## 为什么放弃"末行是 JSON"这个约定
    #
    # figure.py 与 pdf_structure.py 用末行输出，因为它们的输出干净。
    # 但视频引擎会调用 yt-dlp，而 yt-dlp 的下载进度条写到 **stdout**：
    #
    #     [download]   0.1% of    9.88MiB at  578.02KiB/s ETA 00:17\r
    #
    # 这些进度行带 \r 且不断刷新，最后一"行"可能只是半截进度条，
    # 于是 JSON 解析必然失败。
    #
    # 用命令行手动测时不会发现——因为 `Select-Object -Last 1`
    # 恰好取到了真正的最后一行（那行是干净的 JSON）。
    # 这是又一个"只有真实调用才暴露"的坑。
    #
    # 现在的做法：结果写进 `--out` 指定的文件，stdout 只留人看的日志，
    # 两者彻底分开。
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, ValueError):
        import io
        sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

    out_path = None
    try:
        argv = sys.argv[1:]
        if "--out" in argv:
            index = argv.index("--out")
            out_path = argv[index + 1]
            del argv[index:index + 2]

        if len(argv) < 2:
            raise ValueError("用法：video_probe.py <url> <workdir> [json-options] [--out result.json]")
        url = argv[0]
        workdir = argv[1]
        options = json.loads(argv[2]) if len(argv) > 2 else {}

        yt_dlp = find_ytdlp()
        if yt_dlp is None:
            raise RuntimeError("未安装 yt-dlp：pip install yt-dlp")

        ffmpeg = find_ffmpeg()
        result = probe(url, workdir, options, yt_dlp, ffmpeg)
        result["ffmpeg"] = ffmpeg
    except Exception as error:  # noqa: BLE001
        result = {
            "ok": False,
            "error": str(error),
            "errorType": type(error).__name__,
            "trace": traceback.format_exc(limit=3) if os.environ.get("RD_DEBUG") else None,
        }

    payload = json.dumps(result, ensure_ascii=False)

    if out_path:
        # 先写临时文件再改名：读取方永远看不到写了一半的文件
        tmp = f"{out_path}.tmp"
        with open(tmp, "w", encoding="utf-8") as handle:
            handle.write(payload)
        os.replace(tmp, out_path)
        print(f"result written to {out_path}")
    else:
        print(payload)


if __name__ == "__main__":
    main()
