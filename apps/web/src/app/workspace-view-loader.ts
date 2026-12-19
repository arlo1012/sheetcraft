// Vite remembers preloaded URLs even after a stylesheet fails. Retrying the import
// alone can mount an unstyled view. Track only links inserted by this view's loader.
const unfinished = new WeakMap<HTMLLinkElement, string>();
const styles = () => document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]');

async function retryStyle(link: HTMLLinkElement) {
  const retry = link.cloneNode(false) as HTMLLinkElement;
  try {
    await new Promise<void>((resolve, reject) => {
      retry.onload = () => resolve();
      retry.onerror = () => reject(new Error("Stylesheet unavailable"));
      link.replaceWith(retry);
    });
  } finally {
    retry.onload = retry.onerror = null;
  }
}

export async function loadWorkspaceView<T>(name: string, load: () => Promise<T>): Promise<T> {
  const previous = new Set(styles());
  const retry = [...previous].filter((link) => unfinished.get(link) === name);
  const view = load();
  const retries = retry.map(retryStyle);
  for (const link of styles()) {
    if (previous.has(link)) continue;
    unfinished.set(link, name);
    link.addEventListener("load", () => unfinished.delete(link), { once: true });
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const [result] = await Promise.race([
      Promise.all([view, ...retries] as const),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("View load timed out")), 15_000);
      }),
    ]);
    return result;
  } finally {
    clearTimeout(timer);
  }
}
