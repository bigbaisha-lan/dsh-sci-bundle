/** Shared yt-dlp source-specific extractor arguments. */
export function isYouTubeUrl(url) {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return h === 'youtube.com' || h.endsWith('.youtube.com') || h === 'youtu.be' || h === 'youtube-nocookie.com' || h.endsWith('.youtube-nocookie.com');
  } catch { return false; }
}

/**
 * youtube-dl/yt-dlp version-appropriate default client selection is the path
 * that actually works: yt-dlp 2026.12.12 defaults succeeded with authorized
 * browser cookies while the previously pinned web_embedded/android_vr/tv list
 * exposed only a single 403-prone format. Do not pin a stale client list here.
 */
export function ytDlpSourceArgs(url) {
  return [];
}
