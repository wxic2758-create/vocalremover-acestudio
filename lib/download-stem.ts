export function downloadStem(url: string | undefined, filename: string) {
  if (!url) return;
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
}
