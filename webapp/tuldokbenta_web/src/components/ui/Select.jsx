// components/ui/Select.jsx
// Reusable Clean Linen & Slate dropdown primitive.
// Keeps the native <select> in the DOM for form semantics, accessibility, and
// zero-cost test compatibility. Opens an anchored boxy popover below/above the
// field on both mobile and desktop, switching to an upper-centered searchable
// card on mobile (<640px) only when there are 8+ options so the keyboard never
// covers the filter input.
import {
  Children,
  Fragment,
  isValidElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { lockBodyScroll } from "../../utils/bodyScrollLock";

const SIZES = {
  xs: "min-h-9 pl-2.5 pr-8 py-1 text-xs",
  sm: "min-h-10 pl-3 pr-9 py-1.5 text-xs sm:text-sm",
  // 16px on mobile prevents iOS Safari auto-zoom while keeping 14px on sm+.
  md: "min-h-11 pl-3 pr-9 py-2 text-base sm:text-sm",
};

const TONES = {
  default:
    "border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 hover:border-gray-400 dark:hover:border-gray-600 focus:border-blue-500 focus:ring-blue-500/25",
  subtle:
    "border-gray-200 dark:border-gray-700 bg-gray-100 dark:bg-gray-800 text-gray-900 dark:text-gray-100 hover:border-gray-300 dark:hover:border-gray-600 focus:border-blue-500 focus:ring-blue-500/25",
  warning:
    "border-amber-400 dark:border-amber-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 hover:border-amber-500 focus:border-amber-500 focus:ring-amber-500/25",
  purple:
    "border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 hover:border-gray-400 dark:hover:border-gray-600 focus:border-purple-500 focus:ring-purple-500/25",
  green:
    "border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 hover:border-gray-400 dark:hover:border-gray-600 focus:border-emerald-500 focus:ring-emerald-500/25",
};

const SEARCH_THRESHOLD = 8;

const flattenText = (node) => {
  if (node === null || node === undefined || typeof node === "boolean") {
    return "";
  }
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(flattenText).join("");
  }
  if (isValidElement(node)) {
    return flattenText(node.props?.children);
  }
  return "";
};

const extractOptions = (children, group = null, out = []) => {
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;

    if (child.type === Fragment) {
      extractOptions(child.props.children, group, out);
      return;
    }

    if (child.type === "optgroup") {
      extractOptions(child.props.children, child.props.label || null, out);
      return;
    }

    if (child.type === "option") {
      const label = flattenText(child.props.children).trim();
      const value =
        child.props.value !== undefined ? String(child.props.value) : label;
      out.push({
        value,
        label: label || value,
        disabled: Boolean(child.props.disabled),
        group,
      });
    }
  });
  return out;
};

const resolveSheetTitle = (selectEl, ariaLabel) => {
  if (ariaLabel) return ariaLabel;
  if (selectEl?.id && typeof document !== "undefined") {
    const labelEl = document.querySelector(`label[for="${selectEl.id}"]`);
    const text = labelEl?.textContent?.replace(/\*$/, "").trim();
    if (text) return text;
  }
  return "Select an option";
};

const computePopoverStyle = (rect, isMobile = false) => {
  const vh = window.innerHeight || 768;
  const vw = window.innerWidth || 1024;
  const minWidth = isMobile ? 180 : 200;
  const width = Math.min(Math.max(rect.width, minWidth), vw - 16);
  const left = Math.max(8, Math.min(rect.left, vw - width - 8));
  const spaceBelow = vh - rect.bottom - 8;
  const spaceAbove = rect.top - 8;

  if (spaceBelow < 220 && spaceAbove > spaceBelow) {
    return {
      left: `${left}px`,
      bottom: `${vh - rect.top + 4}px`,
      width: `${width}px`,
      maxHeight: `${Math.max(140, Math.min(280, spaceAbove))}px`,
    };
  }

  return {
    left: `${left}px`,
    top: `${rect.bottom + 4}px`,
    width: `${width}px`,
    maxHeight: `${Math.max(140, Math.min(280, spaceBelow))}px`,
  };
};

const Select = ({
  size = "md",
  tone = "default",
  fullWidth = true,
  leadingIcon = null,
  wrapperClassName = "",
  className = "",
  disabled = false,
  value,
  defaultValue,
  onChange,
  name,
  children,
  ...rest
}) => {
  const selectRef = useRef(null);
  const menuRef = useRef(null);
  const searchInputRef = useRef(null);
  const optionRefs = useRef([]);

  const [open, setOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [popoverStyle, setPopoverStyle] = useState(null);
  const [sheetTitle, setSheetTitle] = useState("Select an option");
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(-1);

  const isControlled = value !== undefined;
  const options = useMemo(() => extractOptions(children), [children]);
  const showSearch = options.length >= SEARCH_THRESHOLD;
  const useCenteredModal = isMobile && showSearch;

  const filteredOptions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.group && opt.group.toLowerCase().includes(q))
    );
  }, [options, searchQuery]);

  const currentValue = isControlled
    ? String(value ?? "")
    : String(selectRef.current?.value ?? defaultValue ?? "");

  const closeMenu = useCallback((restoreFocus = false) => {
    setOpen(false);
    setSearchQuery("");
    setHighlightedIndex(-1);
    if (restoreFocus) {
      selectRef.current?.focus();
    }
  }, []);

  const openMenu = useCallback(() => {
    if (disabled) return;
    const mobile =
      typeof window !== "undefined" && window.innerWidth < 640;
    const centered = mobile && options.length >= SEARCH_THRESHOLD;
    setIsMobile(mobile);
    setSheetTitle(resolveSheetTitle(selectRef.current, rest["aria-label"]));
    setSearchQuery("");

    if (!centered && selectRef.current) {
      setPopoverStyle(
        computePopoverStyle(selectRef.current.getBoundingClientRect(), mobile)
      );
    } else {
      setPopoverStyle(null);
    }

    const activeIdx = options.findIndex(
      (opt) => opt.value === currentValue && !opt.disabled
    );
    const firstEnabledIdx = options.findIndex((opt) => !opt.disabled);
    setHighlightedIndex(activeIdx >= 0 ? activeIdx : firstEnabledIdx);
    setOpen(true);
  }, [disabled, options, currentValue, rest["aria-label"]]);

  const handleToggle = useCallback(
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (disabled) return;
      if (open) {
        closeMenu(true);
      } else {
        selectRef.current?.focus();
        openMenu();
      }
    },
    [disabled, open, closeMenu, openMenu]
  );

  const handleOverlayMouseDown = useCallback((e) => {
    // Prevents native OS select popup from opening on mousedown while letting
    // click toggle the custom menu smoothly.
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handleSelectKeyDown = useCallback(
    (e) => {
      if (disabled) return;
      if (
        e.key === "Enter" ||
        e.key === " " ||
        e.key === "ArrowDown" ||
        e.key === "ArrowUp"
      ) {
        e.preventDefault();
        e.stopPropagation();
        if (!open) openMenu();
      }
    },
    [disabled, open, openMenu]
  );

  const handlePick = useCallback(
    (opt) => {
      if (!opt || opt.disabled) return;
      const prevVal = isControlled
        ? String(value ?? "")
        : String(selectRef.current?.value ?? "");

      if (!isControlled && selectRef.current) {
        selectRef.current.value = opt.value;
      }

      if (opt.value !== prevVal) {
        const syntheticEvent = {
          target: { value: opt.value, name },
          currentTarget: { value: opt.value, name },
        };
        onChange?.(syntheticEvent);
      }

      closeMenu(true);
    },
    [isControlled, value, name, onChange, closeMenu]
  );

  // Close when the control becomes disabled while open.
  useEffect(() => {
    if (disabled && open) closeMenu(false);
  }, [disabled, open, closeMenu]);

  // Lock body scroll only for the centered modal on long mobile lists.
  useEffect(() => {
    if (!open || !useCenteredModal) return undefined;
    return lockBodyScroll();
  }, [open, useCenteredModal]);

  // Focus search bar on open when searchable.
  useEffect(() => {
    if (!open || !showSearch) return;
    const id = requestAnimationFrame(() => searchInputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open, showSearch]);

  // Reset highlighted index when search query changes.
  useEffect(() => {
    if (!open) return;
    if (searchQuery.trim() === "") return;
    const firstEnabled = filteredOptions.findIndex((o) => !o.disabled);
    setHighlightedIndex(firstEnabled);
  }, [open, searchQuery, filteredOptions]);

  // Keep highlighted option scrolled into view.
  useEffect(() => {
    if (!open || highlightedIndex < 0) return;
    const el = optionRefs.current[highlightedIndex];
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [open, highlightedIndex]);

  // Capture-phase keyboard navigation + Escape (stops parent Modal closing).
  useEffect(() => {
    if (!open) return undefined;

    const moveHighlight = (step) => {
      if (filteredOptions.length === 0) return;
      let idx = highlightedIndex;
      for (let i = 0; i < filteredOptions.length; i += 1) {
        idx =
          (idx + step + filteredOptions.length) % filteredOptions.length;
        if (!filteredOptions[idx].disabled) {
          setHighlightedIndex(idx);
          return;
        }
      }
    };

    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        moveHighlight(1);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        moveHighlight(-1);
        return;
      }
      if (e.key === "Enter") {
        const activeTag = document.activeElement?.getAttribute("aria-label");
        if (activeTag === "Close options") return;
        const picked = filteredOptions[highlightedIndex];
        if (picked && !picked.disabled) {
          e.preventDefault();
          e.stopPropagation();
          handlePick(picked);
        }
      }
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open, filteredOptions, highlightedIndex, closeMenu, handlePick]);

  // Close anchored popover on outside pointerdown, resize, or outside scroll.
  useEffect(() => {
    if (!open || useCenteredModal) return undefined;

    const onPointerDown = (e) => {
      if (
        menuRef.current?.contains(e.target) ||
        selectRef.current?.parentElement?.contains(e.target)
      ) {
        return;
      }
      closeMenu(false);
    };
    const onResize = () => closeMenu(false);
    const onScroll = (e) => {
      if (menuRef.current?.contains(e.target)) return;
      closeMenu(false);
    };

    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, useCenteredModal, closeMenu]);

  const sizeClass = SIZES[size] ?? SIZES.md;
  const toneClass = TONES[tone] ?? TONES.default;

  const renderOptionsList = (rowClassName) => {
    if (filteredOptions.length === 0) {
      return (
        <p className="px-3 py-6 text-center text-sm italic text-gray-500 dark:text-gray-400">
          No matching options.
        </p>
      );
    }

    let lastGroup = null;
    optionRefs.current = [];

    return filteredOptions.map((opt, idx) => {
      const showGroupHeader = opt.group && opt.group !== lastGroup;
      if (opt.group) lastGroup = opt.group;
      const isSelected = opt.value === currentValue;
      const isHighlighted = idx === highlightedIndex;

      return (
        <Fragment key={`${opt.group ?? ""}-${opt.value}-${idx}`}>
          {showGroupHeader && (
            <div className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500 select-none">
              {opt.group}
            </div>
          )}
          <button
            ref={(el) => {
              optionRefs.current[idx] = el;
            }}
            type="button"
            role="option"
            aria-selected={isSelected}
            disabled={opt.disabled}
            onMouseEnter={() => {
              if (!opt.disabled) setHighlightedIndex(idx);
            }}
            onClick={(e) => {
              e.stopPropagation();
              handlePick(opt);
            }}
            className={`w-full text-left flex items-center justify-between gap-2 rounded-md transition-colors ${rowClassName} ${
              opt.disabled
                ? "opacity-45 cursor-not-allowed text-gray-400 dark:text-gray-500"
                : isSelected
                  ? "bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-semibold"
                  : isHighlighted
                    ? "bg-gray-100 dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                    : "text-gray-800 dark:text-gray-100 hover:bg-gray-100 dark:hover:bg-gray-800 active:bg-gray-200 dark:active:bg-gray-700"
            }`}
          >
            <span className="truncate">{opt.label}</span>
            {isSelected && (
              <Check
                size={16}
                className="shrink-0 text-blue-600 dark:text-blue-400"
                aria-hidden="true"
              />
            )}
          </button>
        </Fragment>
      );
    });
  };

  const renderSearchBar = () =>
    showSearch ? (
      <div className="p-2 border-b border-gray-200 dark:border-gray-700 shrink-0">
        <div className="relative">
          <Search
            size={15}
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 dark:text-gray-500"
          />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter options…"
            aria-label="Filter options"
            className="w-full min-h-9 pl-8 pr-8 rounded-md border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-sm text-gray-900 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="Clear option filter"
              onClick={() => setSearchQuery("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    ) : null;

  const portalMenu =
    open && typeof document !== "undefined"
      ? createPortal(
          useCenteredModal ? (
            <div
              className="fixed inset-0 z-[70] bg-black/45 dark:bg-black/65 backdrop-blur-xs flex items-start justify-center pt-14 px-4"
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) closeMenu(true);
              }}
            >
              <div
                ref={menuRef}
                role="dialog"
                aria-modal="true"
                aria-label={sheetTitle}
                className="w-full max-w-sm max-h-[70vh] flex flex-col rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-2xl overflow-hidden"
              >
                <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-gray-200 dark:border-gray-700 shrink-0">
                  <span className="font-semibold text-sm text-gray-900 dark:text-gray-100 truncate">
                    {sheetTitle}
                  </span>
                  <button
                    type="button"
                    aria-label="Close options"
                    onClick={() => closeMenu(true)}
                    className="w-9 h-9 -mr-1.5 flex items-center justify-center rounded-md text-gray-500 hover:text-gray-900 hover:bg-gray-100 dark:text-gray-400 dark:hover:text-gray-100 dark:hover:bg-gray-800 transition-colors"
                  >
                    <X size={18} aria-hidden="true" />
                  </button>
                </div>

                {renderSearchBar()}

                <div
                  role="listbox"
                  aria-label={sheetTitle}
                  className="flex-1 overflow-y-auto p-1.5 space-y-0.5"
                >
                  {renderOptionsList("min-h-11 px-3 py-2.5 text-sm")}
                </div>
              </div>
            </div>
          ) : (
            <div
              ref={menuRef}
              style={popoverStyle ?? undefined}
              className="fixed z-[70] rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-xl overflow-hidden flex flex-col"
            >
              {renderSearchBar()}
              <div
                role="listbox"
                aria-label={sheetTitle}
                className="overflow-y-auto p-1 space-y-0.5 max-h-64"
              >
                {renderOptionsList("min-h-11 sm:min-h-10 px-2.5 py-2 text-sm")}
              </div>
            </div>
          ),
          document.body
        )
      : null;

  return (
    <span
      className={`relative ${fullWidth ? "block w-full" : "inline-block"} ${wrapperClassName}`}
    >
      {leadingIcon && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 left-0 flex items-center pl-2.5 text-gray-500 dark:text-gray-400 ${
            disabled ? "opacity-50" : ""
          }`}
        >
          {leadingIcon}
        </span>
      )}
      <select
        ref={selectRef}
        disabled={disabled}
        name={name}
        value={value}
        defaultValue={defaultValue}
        onChange={onChange}
        onKeyDown={handleSelectKeyDown}
        aria-expanded={open}
        className={`w-full appearance-none rounded-lg border shadow-[0_1px_2px_rgba(0,0,0,0.03)] font-medium truncate outline-none focus:ring-2 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${sizeClass} ${
          leadingIcon ? "pl-8" : ""
        } ${toneClass} ${className}`}
        {...rest}
      >
        {children}
      </select>
      {!disabled && (
        <span
          aria-hidden="true"
          data-testid="select-trigger-overlay"
          onMouseDown={handleOverlayMouseDown}
          onClick={handleToggle}
          className="absolute inset-0 cursor-pointer rounded-lg"
        />
      )}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-y-0 right-0 flex items-center pr-2.5 text-gray-500 dark:text-gray-400 ${
          disabled ? "opacity-50" : ""
        }`}
      >
        <ChevronDown
          size={size === "xs" ? 14 : 16}
          className={`transition-transform duration-150 ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </span>
      {portalMenu}
    </span>
  );
};

export default Select;
