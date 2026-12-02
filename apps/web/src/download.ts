// Saves a file the app made to the visitor's computer, through the browser's
// own download, so nothing leaves the page but the file itself.

/** Downloads `blob` as a file named `name`. */
export function download(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  // The download has the file by then; the address is only needed to start it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
