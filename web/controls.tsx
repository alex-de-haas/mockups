import { useId, useRef, useEffect, type ReactNode, type KeyboardEvent, type ComponentProps } from "react";
import { CloudOff, LoaderCircle, RefreshCw, Search, X } from "lucide-react";

export function IconButton({
  label,
  className = "",
  ...props
}: ComponentProps<"button"> & { label: string }) {
  return <button type="button" className={"icon " + className} aria-label={label} title={label} {...props} />;
}

export function SearchField({
  label,
  value,
  onChange,
  className = "",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <div className={"search " + className}>
      <Search />
      <input
        type="search"
        ref={field}
        aria-label={label}
        placeholder={label}
        value={value}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => onChange(e.currentTarget.value)}
      />
      {value && (
        <IconButton
          label="Очистить поле"
          onClick={() => {
            onChange("");
            field.current?.focus();
          }}
        >
          <X />
        </IconButton>
      )}
    </div>
  );
}

export function Notice({
  error,
  retry,
  className = "",
  children,
}: {
  error?: string;
  retry?: () => void;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <section className={"notice " + className} role={error ? "alert" : "status"}>
      {error ? <CloudOff /> : <LoaderCircle className="motion-safe:animate-spin" />}
      <h2>{error ?? "Загружаем макеты…"}</h2>
      {error && retry && (
        <button className="button primary" onClick={retry}>
          <RefreshCw />
          Повторить
        </button>
      )}
      {children}
    </section>
  );
}

export function Popup({
  label,
  trigger,
  children,
  className = "",
}: {
  label: string;
  trigger: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);

  function position(panel: HTMLDivElement) {
    const rect = button.current!.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = panel;
    const top = rect.bottom + height + 12 > innerHeight ? rect.top - height - 6 : rect.bottom + 6;
    panel.style.left = Math.max(6, Math.min(rect.left, innerWidth - width - 6)) + "px";
    panel.style.top = Math.max(6, top) + "px";
    const current =
      panel.querySelector<HTMLElement>('[aria-current="true"]') ?? panel.querySelector("button");
    (current ?? panel).focus();
  }
  useEffect(() => {
    const close = () => popup.current?.hidePopover();
    window.addEventListener("resize", close);
    return () => window.removeEventListener("resize", close);
  }, []);

  function keyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const options = Array.from(event.currentTarget.querySelectorAll("button"));
    if (!options.length) return;
    event.preventDefault();
    const index = options.findIndex((option) => option === document.activeElement);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? options.length - 1
          : (index + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
    options[next].focus();
  }
  return (
    <>
      <button
        ref={button}
        className={className}
        aria-label={label}
        title={label}
        popoverTarget={id}
        aria-haspopup="dialog"
      >
        {trigger}
      </button>
      <div
        id={id}
        popover="auto"
        role="dialog"
        aria-label={label}
        className="popup"
        tabIndex={-1}
        ref={popup}
        onToggle={(e) => {
          if (e.currentTarget.matches(":popover-open")) position(e.currentTarget);
        }}
        onKeyDown={keyboard}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget) && e.relatedTarget !== button.current)
            e.currentTarget.hidePopover();
        }}
        onClick={(e) => {
          if ((e.target as Element).closest("button")) {
            e.currentTarget.hidePopover();
            button.current?.focus();
          }
        }}
      >
        {children}
      </div>
    </>
  );
}

export function Dialog({
  title,
  onClose,
  children,
  className = "",
  open = true,
}: {
  title: string;
  open?: boolean;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!open) return;
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, [open]);
  return (
    <dialog
      ref={dialog}
      className={className}
      aria-label={title}
      onCancel={(e) => {
        e.stopPropagation();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {children}
    </dialog>
  );
}
