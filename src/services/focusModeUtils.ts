export interface FocusKeyboardEventLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  target?: EventTarget | null;
}

/**
 * Returns true when keyboard focus is inside an editable form field or rich-text input,
 * preventing single-key shortcuts like 'f' from interfering with typing.
 */
export function shouldIgnoreFocusShortcut(target: EventTarget | null | undefined): boolean {
  if (!target || typeof target !== 'object') {
    return false;
  }

  const el = target as {
    tagName?: string;
    isContentEditable?: boolean;
    closest?: (selector: string) => unknown;
  };

  if (el.isContentEditable) {
    return true;
  }

  const tag = (el.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'OPTION') {
    return true;
  }

  if (typeof el.closest === 'function') {
    try {
      if (el.closest('input, textarea, select, [contenteditable="true"]')) {
        return true;
      }
    } catch {
      // Ignore non-DOM mock targets
    }
  }

  return false;
}

export type FocusShortcutAction = 'toggle' | 'exit' | 'none';

/**
 * Determines what Focus Mode action a keyboard event should trigger.
 */
export function resolveFocusShortcutAction(params: {
  event: FocusKeyboardEventLike;
  isFocusMode: boolean;
  activeView: string;
  hasOpenModal?: boolean;
}): FocusShortcutAction {
  const { event, isFocusMode, activeView, hasOpenModal = false } = params;

  if (activeView !== 'play') {
    return 'none';
  }

  if (event.key === 'Escape') {
    return isFocusMode && !hasOpenModal ? 'exit' : 'none';
  }

  if (event.ctrlKey || event.metaKey || event.altKey) {
    return 'none';
  }

  if (hasOpenModal || shouldIgnoreFocusShortcut(event.target)) {
    return 'none';
  }

  if (event.key === 'f' || event.key === 'F') {
    return 'toggle';
  }

  return 'none';
}

/**
 * Checks whether the browser supports native Fullscreen API without throwing in SSR/Node.
 */
export function isBrowserFullscreenSupported(doc: Document | undefined = typeof document !== 'undefined' ? document : undefined): boolean {
  if (!doc) return false;
  const root = doc.documentElement as any;
  return Boolean(
    doc.fullscreenEnabled !== false &&
      (typeof root?.requestFullscreen === 'function' ||
        typeof root?.webkitRequestFullscreen === 'function')
  );
}

export function getActiveFullscreenElement(
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined
): Element | null {
  if (!doc) return null;
  const anyDoc = doc as any;
  return doc.fullscreenElement || anyDoc.webkitFullscreenElement || null;
}

/**
 * Attempts to enter native browser fullscreen on `element`.
 * Returns `true` if native fullscreen succeeded, or `false` if unavailable/rejected
 * so the caller can seamlessly rely on fixed full-viewport CSS Focus Mode.
 */
export async function requestFullscreenSafe(element: HTMLElement | null): Promise<boolean> {
  if (!element) return false;
  const anyEl = element as any;
  try {
    if (typeof element.requestFullscreen === 'function') {
      await element.requestFullscreen();
      return true;
    }
    if (typeof anyEl.webkitRequestFullscreen === 'function') {
      await anyEl.webkitRequestFullscreen();
      return true;
    }
  } catch {
    // Expected in restricted iframes / automated browsers without user gesture
  }
  return false;
}

/**
 * Safely exits native browser fullscreen if currently active.
 */
export async function exitFullscreenSafe(
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined
): Promise<boolean> {
  if (!doc) return false;
  const activeEl = getActiveFullscreenElement(doc);
  if (!activeEl) return false;
  const anyDoc = doc as any;
  try {
    if (typeof doc.exitFullscreen === 'function') {
      await doc.exitFullscreen();
      return true;
    }
    if (typeof anyDoc.webkitExitFullscreen === 'function') {
      await anyDoc.webkitExitFullscreen();
      return true;
    }
  } catch {
    // Ignore errors if already exited
  }
  return false;
}
