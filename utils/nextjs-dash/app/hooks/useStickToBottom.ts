'use client';

import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

/** How close to the end, in pixels, still counts as being at the bottom. */
const BOTTOM_TOLERANCE_PX = 40;

function isNearBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_TOLERANCE_PX;
}

/**
 * Keeps a scrollable log at its newest entry, unless the user has scrolled up.
 * Pass both returned values to the scrolling element.
 *
 * @param content the rendered content; a new reference means it may have changed
 * @param onFollowingChange called with false when the user scrolls up, and with true when the
 *   log follows its newest entry again or is removed
 */
export function useStickToBottom(
  content: unknown,
  onFollowingChange?: (following: boolean) => void,
) {
  const ref = useRef<HTMLDivElement>(null);
  const following = useRef(true);

  const setFollowing = useCallback(
    (next: boolean) => {
      if (following.current === next) return;
      following.current = next;
      onFollowingChange?.(next);
    },
    [onFollowingChange],
  );

  useEffect(() => {
    if (!following.current) onFollowingChange?.(false);
    return () => onFollowingChange?.(true);
  }, [onFollowingChange]);

  const onScroll = useCallback(() => {
    if (ref.current) setFollowing(isNearBottom(ref.current));
  }, [setFollowing]);

  // A layout effect, so that no scroll event can run between new content being
  // added and this scroll. It would look as if the user had scrolled up.
  useLayoutEffect(() => {
    const el = ref.current;
    // Without a size, as in a hidden tab, the position says nothing about the user.
    if (!el?.clientHeight) return;
    // Replaced or cleared content can end up at the bottom without a scroll event.
    if (isNearBottom(el)) setFollowing(true);
    if (following.current) el.scrollTop = el.scrollHeight;
  }, [content, setFollowing]);

  return { ref, onScroll };
}
