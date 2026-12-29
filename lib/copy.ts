/** Put text on the clipboard. The clipboard API exists on https and localhost only, so plain http (the tailnet) uses a selection. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const focused = document.activeElement as HTMLElement | null;
    const box = document.createElement("textarea");
    box.value = text;
    box.style.cssText = "position:fixed;top:0;left:0;opacity:0";
    document.body.appendChild(box);
    box.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      // Reported as not copied.
    }
    box.remove();
    focused?.focus?.();
    return copied;
  }
}
