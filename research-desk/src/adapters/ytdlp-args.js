/** Shared yt-dlp source-specific extractor arguments. */
export function isYouTubeUrl(url) {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return h === 'youtube.com' || h.endsWith('.youtube.com') || h === 'youtu.be' || h === 'youtube-nocookie.com' || h.endsWith('.youtube-nocookie.com');
  } catch { return false; }
}

/**
 * Some networks/YouTube endpoints reject the default clients with "No video
 * formats found" while embedded/VR/tv clients still expose the same public
 * formats. This is a yt-dlp client selection only; no access control or
 * authentication is bypassed, and cookie/session rules remain unchanged.
 */
export function ytDlpSourceArgs(url) {
  return isYouTubeUrl(url) ? ['--extractor-args', 'youtube:player_client=web_embedded,android_vr,tv'] : [];
}
