import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react';

export type ModalPlacement = 'center' | 'sheet' | 'top';

interface ModalDialogProps {
  isOpen: boolean;
  onClose: () => void;
  dismissible?: boolean;
  /** Return true to intercept Esc/cancel without closing the modal. */
  onCancelRequest?: () => boolean;
  ariaLabelledBy?: string;
  ariaLabel?: string;
  placement?: ModalPlacement;
  className?: string;
  children: ReactNode;
}

const PLACEMENT_CLASSES: Record<ModalPlacement, string> = {
  center: 'm-auto w-[calc(100%-1.5rem)] sm:w-[calc(100%-3rem)]',
  sheet: 'mt-auto mb-0 mx-auto sm:my-auto w-full sm:w-[calc(100%-2rem)]',
  top: 'mt-[10vh] mb-auto mx-auto w-[calc(100%-2rem)]',
};

/**
 * Native <dialog> modal wrapper.
 * Provides top-layer rendering, inert background, focus containment, Esc/back-gesture
 * dismissal, focus return to invoker, and pure-CSS scroll containment without mutating body overflow.
 */
export function ModalDialog({
  isOpen,
  onClose,
  dismissible = true,
  onCancelRequest,
  ariaLabelledBy,
  ariaLabel,
  placement = 'center',
  className = '',
  children,
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const dismissibleRef = useRef(dismissible);
  dismissibleRef.current = dismissible;
  const onCancelRequestRef = useRef(onCancelRequest);
  onCancelRequestRef.current = onCancelRequest;
  const closingFromCleanupRef = useRef(false);

  // Open via showModal() and close before DOM removal so browsers return focus to the invoker.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return;

    closingFromCleanupRef.current = false;
    if (!dialog.open) {
      dialog.showModal();
    }

    return () => {
      if (dialog.open) {
        closingFromCleanupRef.current = true;
        dialog.close();
      }
    };
  }, [isOpen]);

  // Wire native cancel/close events and Safari fallback for closedby="any" light dismiss.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return;

    const handleCancel = (e: Event) => {
      if (!dismissibleRef.current) {
        e.preventDefault();
        return;
      }
      if (onCancelRequestRef.current?.()) {
        e.preventDefault();
      }
    };

    const handleClose = () => {
      dialog.returnValue = '';
      if (closingFromCleanupRef.current) {
        closingFromCleanupRef.current = false;
        return;
      }
      onCloseRef.current();
    };

    dialog.addEventListener('cancel', handleCancel);
    dialog.addEventListener('close', handleClose);

    // Fallback light dismiss when native <dialog closedby> is unsupported (e.g., Safari).
    let removeLightDismiss: (() => void) | null = null;
    if (
      typeof HTMLDialogElement !== 'undefined' &&
      !('closedBy' in HTMLDialogElement.prototype)
    ) {
      const isOutside = (e: PointerEvent) => {
        const rect = dialog.getBoundingClientRect();
        return (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        );
      };

      let pressedOutside = false;
      const handlePointerDown = (e: PointerEvent) => {
        pressedOutside = dismissibleRef.current && isOutside(e);
      };
      const handlePointerUp = (e: PointerEvent) => {
        if (pressedOutside && dismissibleRef.current && isOutside(e)) {
          pressedOutside = false;
          dialog.close();
        } else {
          pressedOutside = false;
        }
      };

      dialog.addEventListener('pointerdown', handlePointerDown);
      dialog.addEventListener('pointerup', handlePointerUp);
      removeLightDismiss = () => {
        dialog.removeEventListener('pointerdown', handlePointerDown);
        dialog.removeEventListener('pointerup', handlePointerUp);
      };
    }

    return () => {
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('close', handleClose);
      removeLightDismiss?.();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const closedByAttr = {
    closedby: dismissible ? 'any' : 'none',
  } as Record<string, string>;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={ariaLabelledBy}
      aria-label={ariaLabel}
      {...closedByAttr}
      className={`modal-dialog ${PLACEMENT_CLASSES[placement]} ${className}`}
    >
      {children}
    </dialog>
  );
}
