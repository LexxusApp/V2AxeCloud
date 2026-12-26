export function canSharePdf(
  file: File,
  nav: Pick<Navigator, "canShare" | "share"> = navigator,
) {
  try {
    return (
      typeof nav.share === "function" &&
      typeof nav.canShare === "function" &&
      nav.canShare({ files: [file] })
    );
  } catch {
    return false;
  }
}
export async function sharePreparedPdf(
  file: File,
  nav: Pick<Navigator, "canShare" | "share"> = navigator,
) {
  if (!canSharePdf(file, nav)) return "unavailable";
  try {
    await nav.share({ files: [file], title: "Relatório de compras" });
    return "opened";
  } catch (error) {
    return (error as { name?: string })?.name === "AbortError"
      ? "cancelled"
      : "unavailable";
  }
}
export function downloadPreparedPdf(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
