/**
 * Returns `true` when running on a Windows host.
 * Works in both browser and Tauri WebView environments.
 */
export function isWindowsRuntime() {
  return typeof navigator !== "undefined" && /Win/.test(navigator.userAgent);
}

/**
 * Returns `true` when running on a macOS host.
 * Works in both browser and Tauri WebView environments.
 */
export function isMacRuntime() {
  return typeof navigator !== "undefined" && /Mac|Macintosh/.test(navigator.userAgent);
}
