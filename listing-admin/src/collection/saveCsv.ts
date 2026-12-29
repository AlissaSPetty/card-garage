import { isNativeApp } from "../nativePlatform";

/** Downloads a CSV. The iPhone app has no downloads, so there it opens the share sheet. */
export async function saveCsv(text: string, filename: string): Promise<void> {
  if (isNativeApp()) {
    const file = new File([text], filename, { type: "text/csv" });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] }).catch(() => {});
      return;
    }
  }
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8;" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
