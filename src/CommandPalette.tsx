import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import { Search } from "lucide-react";
import { filterCommands } from "./commandPalette";

export type PaletteCommand = {
  id: string;
  title: string;
  keywords?: string;
  shortcut?: string;
  /** Muted trailing detail, e.g. the current theme or item count. */
  hint?: string;
  disabled?: boolean;
  disabledReason?: string;
  Icon?: LucideIcon;
  run: () => void;
};

const LIST_ID = "command-palette-list";

/**
 * Ctrl+K command palette: a focused search box over the app's actions.
 * Arrow keys move the active row (wrapping), Enter runs it, Escape closes.
 * Disabled commands stay visible so their shortcut/reason can be seen, but
 * they are skipped by keyboard navigation and cannot be run. Closing —
 * with Escape, the backdrop, or by running a command — restores focus to
 * whatever opened the palette; a command that opens a modal then moves
 * focus into that dialog instead.
 */
export function CommandPalette({
  commands,
  onClose,
  onRun,
}: {
  commands: PaletteCommand[];
  onClose: () => void;
  onRun: (command: PaletteCommand) => void;
}) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const restoreFocusTo = useRef<HTMLElement | null>(null);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const inputId = `palette-input-${uid}`;
  const listboxId = `${LIST_ID}-${uid}`;

  const results = useMemo(
    () => filterCommands(commands, query),
    [commands, query],
  );

  // Remember where focus was so closing can put it back — including after
  // running a command, so focus never lands on the unmounted input. A
  // command that opens a modal still wins: its focus-trap effect runs after
  // this cleanup and moves focus into the dialog. The palette is a modal
  // dialog, so Tab stays inside it (the input is its only stop).
  useEffect(() => {
    restoreFocusTo.current = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    return () => {
      restoreFocusTo.current?.focus?.();
    };
  }, []);

  // Keep the active row on the best match as the query changes, even when
  // that command is disabled: Enter then does nothing instead of running a
  // weaker fallback the user did not ask for. Arrow keys (and Home/End)
  // still land only on runnable commands.
  useEffect(() => {
    setActiveIndex(0);
  }, [query]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = results[activeIndex];
  const activeId = active ? `${listboxId}-option-${active.id}` : undefined;

  useEffect(() => {
    if (!activeId) return;
    document
      .getElementById(activeId)
      ?.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);

  const move = (delta: number) => {
    if (!results.some((c) => !c.disabled)) return;
    setActiveIndex((current) => {
      let next = current;
      for (let step = 0; step < results.length; step++) {
        next = (next + delta + results.length) % results.length;
        if (!results[next].disabled) return next;
      }
      return current;
    });
  };

  const run = (command: PaletteCommand) => {
    if (command.disabled) return;
    onRun(command);
  };

  return (
    <div
      className="palette-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className="command-palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
      >
        <div className="palette-search">
          <Search size={16} aria-hidden="true" />
          <input
            ref={inputRef}
            id={inputId}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls={results.length ? listboxId : undefined}
            aria-activedescendant={activeId}
            aria-label="Search commands"
            placeholder="Type a command…"
            autoComplete="off"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                move(1);
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                move(-1);
              } else if (e.key === "Home") {
                e.preventDefault();
                const first = results.findIndex((c) => !c.disabled);
                if (first !== -1) setActiveIndex(first);
              } else if (e.key === "End") {
                e.preventDefault();
                for (let i = results.length - 1; i >= 0; i--) {
                  if (!results[i].disabled) {
                    setActiveIndex(i);
                    break;
                  }
                }
              } else if (e.key === "Enter") {
                e.preventDefault();
                if (active) run(active);
              } else if (e.key === "Tab") {
                e.preventDefault();
                inputRef.current?.focus();
              }
            }}
          />
          <kbd>esc</kbd>
        </div>
        {results.length ? (
          <ul
            ref={listRef}
            className="palette-list"
            id={listboxId}
            role="listbox"
            aria-label="Commands"
          >
            {results.map((command, index) => {
              const Icon = command.Icon;
              return (
                <li
                  key={command.id}
                  id={`${listboxId}-option-${command.id}`}
                  role="option"
                  aria-selected={index === activeIndex}
                  aria-disabled={command.disabled || undefined}
                  aria-label={command.title}
                  title={command.disabledReason || command.title}
                  className={`palette-option${
                    index === activeIndex ? " active" : ""
                  }${command.disabled ? " disabled" : ""}`}
                  onMouseEnter={() => {
                    if (!command.disabled) setActiveIndex(index);
                  }}
                  onClick={() => run(command)}
                >
                  {Icon && <Icon size={15} aria-hidden="true" />}
                  <span className="palette-option-title">{command.title}</span>
                  {command.hint && (
                    <span className="palette-option-hint">{command.hint}</span>
                  )}
                  {command.disabled && command.disabledReason ? (
                    <span className="palette-option-hint">
                      {command.disabledReason}
                    </span>
                  ) : command.shortcut ? (
                    <kbd>{command.shortcut}</kbd>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="palette-empty">No commands match “{query}”.</p>
        )}
        <div className="palette-footer">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> navigate
          </span>
          <span>
            <kbd>↵</kbd> run
          </span>
          <span>
            <kbd>esc</kbd> close
          </span>
        </div>
      </section>
    </div>
  );
}
