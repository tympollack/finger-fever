import React, { useEffect, useRef } from 'react';

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface AccessibleDialogProps {
  testId: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  onClose: () => void;
  className?: string;
  children: React.ReactNode;
}

/**
 * Shared accessible modal wrapper that moves focus inside on mount, traps
 * Tab/Shift+Tab cycling, closes on Escape, and restores prior focus on unmount.
 */
export const AccessibleDialog: React.FC<AccessibleDialogProps> = ({
  testId,
  ariaLabel,
  ariaLabelledBy,
  onClose,
  className = '',
  children,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previouslyFocused =
      typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;

    const root = containerRef.current;
    if (root) {
      const firstFocusable = root.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      (firstFocusable ?? root).focus?.();
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== 'Tab' || !containerRef.current) {
        return;
      }
      const focusables = Array.from(
        containerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      ).filter((el) => el.tabIndex !== -1);
      if (focusables.length === 0) {
        e.preventDefault();
        containerRef.current.focus?.();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey && (!active || active === first || !containerRef.current.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!active || active === last || !containerRef.current.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus();
      }
    };
  }, [onClose]);

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      data-testid={testId}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      className={className}
    >
      {children}
    </div>
  );
};
