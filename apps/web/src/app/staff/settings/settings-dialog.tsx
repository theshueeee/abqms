"use client";

import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";

/**
 * A modal dialog for the Settings pages. It is open for as long as it is mounted; the native element
 * keeps focus inside it and closes it on Escape.
 */
export function SettingsDialog({
  title,
  busy,
  onClose,
  returnFocus,
  children,
}: {
  title: string;
  busy: boolean;
  onClose: () => void;
  returnFocus: () => HTMLElement | null;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const returnFocusRef = useRef(returnFocus);
  returnFocusRef.current = returnFocus;

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => {
      element.close();
      returnFocusRef.current()?.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClose={() => {
        // The browser can close a dialog despite onCancel, for example on a second Escape.
        const element = dialog.current;
        if (!element || element.open) return;
        if (busy) element.showModal();
        else onClose();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-[0_18px_50px_rgba(24,33,31,0.18)] backdrop:bg-slate-900/40"
    >
      <h2 id={titleId} className="text-lg font-black text-slate-900 [overflow-wrap:anywhere]">{title}</h2>
      <div className="mt-4">{children}</div>
    </dialog>
  );
}

export const primaryButtonClass =
  "inline-flex h-10 items-center justify-center rounded-full bg-teal-800 px-5 text-sm font-bold text-white transition hover:bg-teal-900 disabled:cursor-not-allowed disabled:opacity-60";

export const secondaryButtonClass =
  "inline-flex h-10 items-center justify-center rounded-full border border-slate-300 px-5 text-sm font-bold text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60";

export const dangerButtonClass =
  "inline-flex h-10 items-center justify-center rounded-full bg-rose-700 px-5 text-sm font-bold text-white transition hover:bg-rose-800 disabled:cursor-not-allowed disabled:opacity-60";
