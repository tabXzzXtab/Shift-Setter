"use client";

import { isNative } from "./native";

/**
 * A generated file, handed to the phone's share sheet.
 *
 * The app's WebView cannot follow an <a download> to a blob: on iOS nothing
 * happens at all, on Android it depends on the build. So in the native shell
 * the bytes are written to the app's cache with @capacitor/filesystem and the
 * system share sheet is opened on that file (@capacitor/share): Spara i Filer,
 * Mail, AirDrop, whatever the handset offers. The web keeps its download.
 *
 * Both plugins are imported lazily, so a browser never loads them.
 */

function base64(bytes: Uint8Array): string {
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

/** Write the file into the cache and return its native URI. */
export async function writeNativeFile(bytes: Uint8Array, name: string): Promise<string> {
  const { Filesystem, Directory } = await import("@capacitor/filesystem");
  const { uri } = await Filesystem.writeFile({
    path: name,
    data: base64(bytes),
    directory: Directory.Cache,
    recursive: true,
  });
  return uri;
}

export type ShareOutcome = "shared" | "dismissed";

/**
 * Open the share sheet on a file already written. Closing the sheet without
 * choosing is not a failure, and is reported as "dismissed" rather than thrown.
 */
export async function shareNativeFile(uri: string, title: string): Promise<ShareOutcome> {
  const { Share } = await import("@capacitor/share");
  try {
    await Share.share({ title, files: [uri], dialogTitle: title });
    return "shared";
  } catch (e) {
    // The plugin rejects with "Share canceled" when the sheet is dismissed.
    if (String((e as { message?: string })?.message ?? e).toLowerCase().includes("cancel")) {
      return "dismissed";
    }
    throw e;
  }
}

/**
 * A finished file to the person: the share sheet in the app, a download on the
 * web. Closing the sheet is not a failure.
 */
export async function saveFile(bytes: Uint8Array, name: string, type: string): Promise<void> {
  if (isNative()) {
    await shareNativeFile(await writeNativeFile(bytes, name), name);
    return;
  }
  const href = URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type }));
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Safari still needs the address when the click is handled.
  setTimeout(() => URL.revokeObjectURL(href), 10000);
}

export { isNative };
