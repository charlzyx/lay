import * as Application from "expo-application";
import * as Clipboard from "expo-clipboard";
import * as FileSystem from "expo-file-system/legacy";
import * as IntentLauncher from "expo-intent-launcher";
import { Platform } from "react-native";

export type AppUpdate = {
  version: string;
  url: string;
};

type GitHubRelease = {
  tagName: string;
  assetURL: string;
};

const releasesURL = "https://api.github.com/repos/charlzyx/lay/releases/latest";
const versionPattern = /^(?:v)?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/;

export const appVersion = Application.nativeApplicationVersion || "0.0.0";
export const appBuild = Application.nativeBuildVersion || "—";

function versionParts(value: string): [number, number, number] | null {
  const match = versionPattern.exec(value);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function isNewerVersion(candidate: string, current: string): boolean {
  const next = versionParts(candidate);
  const installed = versionParts(current);
  if (!next || !installed) return false;
  for (let index = 0; index < next.length; index += 1) {
    if (next[index] !== installed[index]) return next[index] > installed[index];
  }
  return false;
}

export async function checkForAppUpdate(): Promise<AppUpdate | null> {
  const response = await fetch(releasesURL, {
    headers: { Accept: "application/vnd.github+json" },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`检查更新失败：${response.status}`);
  const release = parseGitHubRelease(await response.json());
  if (!release || !isNewerVersion(release.tagName, appVersion)) return null;
  return { version: release.tagName.replace(/^v/, ""), url: release.assetURL };
}

function parseGitHubRelease(value: unknown): GitHubRelease | null {
  if (
    typeof value !== "object" ||
    value === null ||
    !("draft" in value) ||
    !("prerelease" in value) ||
    !("tag_name" in value) ||
    !("assets" in value) ||
    value.draft === true ||
    value.prerelease === true ||
    typeof value.tag_name !== "string" ||
    !Array.isArray(value.assets)
  ) {
    return null;
  }
  for (const asset of value.assets) {
    if (
      typeof asset === "object" &&
      asset !== null &&
      "name" in asset &&
      "browser_download_url" in asset &&
      typeof asset.name === "string" &&
      asset.name.endsWith("-release.apk") &&
      typeof asset.browser_download_url === "string"
    ) {
      return { tagName: value.tag_name, assetURL: asset.browser_download_url };
    }
  }
  return null;
}

export async function installAppUpdate(update: AppUpdate): Promise<void> {
  if (Platform.OS !== "android") throw new Error("仅 Android 支持 APK 更新");
  try {
    if (!FileSystem.cacheDirectory) throw new Error("无法创建更新下载目录");
    const target = `${FileSystem.cacheDirectory}lay-${update.version}.apk`;
    const result = await FileSystem.downloadAsync(update.url, target);
    if (result.status < 200 || result.status >= 300) {
      throw new Error(`下载更新失败：${result.status}`);
    }
    const contentUri = await FileSystem.getContentUriAsync(result.uri);
    await IntentLauncher.startActivityAsync("android.intent.action.VIEW", {
      data: contentUri,
      flags: 1,
      type: "application/vnd.android.package-archive",
    });
  } catch (error) {
    await Clipboard.setStringAsync(update.url);
    const detail = error instanceof Error && error.message ? `：${error.message}` : "";
    throw new Error(`未能直接安装，下载链接已复制到剪贴板${detail}`);
  }
}
