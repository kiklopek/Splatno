import type { SVGProps } from "react";
import { FilterIcon } from "./filter-icon";
import { CloseIcon } from "./close-icon";
import { ChevronDown } from "./chevron-down";

export type IconName =
  | "close"
  | "chevron-down"
  | "dashboard"
  | "invoice"
  | "bank"
  | "archive"
  | "statement"
  | "mail"
  | "chart"
  | "settings"
  | "filter"
  | "logout"
  | "panel"
  | "plus"
  | "upload"
  | "check"
  | "alert-circle"
  | "alert"
  | "clock"
  | "document"
  | "download"
  | "print"
  | "arrow-left"
  | "arrow-right"
  | "users"
  | "edit"
  | "search"
  | "home"
  | "payment-card"
  | "banknote"
  | "line-chart"
  | "reminder"
  | "calendar"
  | "hourglass"
  | "sparkles"
  | "tick"
  | "bell"
  | "more"
  | "file-invoice";

export function Icon({
  name,
  ...props
}: { name: IconName } & SVGProps<SVGSVGElement>) {
  if (name === "filter") return <FilterIcon {...props} />;
  if (name === "close") return <CloseIcon {...props} />;
  if (name === "chevron-down") return <ChevronDown {...props} />;
  const common = {
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      {...props}
      {...common}
    >
      {name === "sparkles" && <>
        <path d="m10 5 2 5 5 2-5 2-2 5-2-5-5-2 5-2Z" />
        <path d="m19 2 .9 2.1L22 5l-2.1.9L19 8l-.9-2.1L16 5l2.1-.9Z" />
        <path d="M4 18v4m-2-2h4" />
      </>}
      {name === "bell" && (
        <>
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4" />
        </>
      )}
      {name === "more" && (
        <>
          <circle cx="5" cy="12" r="1" fill="currentColor" />
          <circle cx="12" cy="12" r="1" fill="currentColor" />
          <circle cx="19" cy="12" r="1" fill="currentColor" />
        </>
      )}
      {name === "file-invoice" && (
        <>
          <path d="M5 3h10l4 4v14H5Z" />
          <path d="M14 3v5h5M8 12h8M8 16h6M8 8h2" />
        </>
      )}
      {name === "dashboard" && (
        <>
          <rect x="3" y="3" width="7" height="7" rx="2" />
          <rect x="14" y="3" width="7" height="7" rx="2" />
          <rect x="3" y="14" width="7" height="7" rx="2" />
          <rect x="14" y="14" width="7" height="7" rx="2" />
        </>
      )}
      {name === "invoice" && (
        <>
          <path d="M6 3h9l3 3v15l-3-2-3 2-3-2-3 2V3Z" />
          <path d="M9 8h6M9 12h6M9 16h4" />
        </>
      )}
      {name === "bank" && (
        <>
          <path d="m3 9 9-5 9 5H3Z" />
          <path d="M5 9v8M9.5 9v8M14.5 9v8M19 9v8M3 20h18M2 17h20" />
        </>
      )}
      {name === "mail" && (
        <>
          <rect x="3" y="5" width="18" height="14" rx="3" />
          <path d="m4.5 7 7.5 6 7.5-6" />
        </>
      )}
      {name === "edit" && (
        <>
          <path d="m15 4 5 5M4 20l5-1L20 8a2 2 0 0 0-5-5L4 14v6Z" />
        </>
      )}
      {name === "chart" && (
        <>
          <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
        </>
      )}
      {name === "settings" && (
        <>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21H9.6v-.1A1.7 1.7 0 0 0 8.5 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H3V9.6h.1A1.7 1.7 0 0 0 4.6 8.5a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.83-2.83.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1V3h4v.1A1.7 1.7 0 0 0 15.5 4.6a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.83 2.83-.06.06A1.7 1.7 0 0 0 19.4 9c.13.38.35.73.65 1 .3.28.69.42 1.1.4h.1v4h-.1A1.7 1.7 0 0 0 19.4 15Z" />
        </>
      )}
      {name === "panel" && <path d="M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM9 4v16" />}
      {name === "logout" && (
        <>
          <path d="M10 17l5-5-5-5M15 12H3" />
          <path d="M14 4h4a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3h-4" />
        </>
      )}
      {name === "plus" && <path d="M12 5v14M5 12h14" />}
      {name === "upload" && (
        <>
          <path d="M12 16V4M7 9l5-5 5 5" />
          <path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
        </>
      )}
      {name === "download" && (
        <>
          <path d="M12 4v12M7 11l5 5 5-5" />
          <path d="M4 19h16" />
        </>
      )}
      {name === "check" && (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="m8 12 2.5 2.5L16 9" />
        </>
      )}
      {name === "alert-circle" && (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 8v5M12 16h.01" />
        </>
      )}
      {name === "alert" && (
        <>
          <path d="M10.3 4.3 2.8 17.2A2 2 0 0 0 4.5 20h15a2 2 0 0 0 1.7-2.8L13.7 4.3a2 2 0 0 0-3.4 0Z" />
          <path d="M12 9v4M12 17h.01" />
        </>
      )}
      {name === "clock" && (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </>
      )}
      {name === "document" && (
        <>
          <path d="M6 3h8l4 4v14H6V3Z" />
          <path d="M14 3v5h5M9 13h6M9 17h6" />
        </>
      )}
      {name === "archive" && (
        <>
          <rect x="3" y="3" width="18" height="5" rx="1.5" />
          <path d="M5 8v11a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8M10 12h4" />
        </>
      )}
      {name === "statement" && (
        <>
          <rect x="5" y="3" width="14" height="18" rx="2" />
          <path d="M8 7h8M8 11h3M14 11h2M8 15h2M13 15h3M8 19h8" />
        </>
      )}
      {name === "print" && (
        <>
          <path d="M7 9V3h10v6M7 18H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
          <path d="M7 14h10v7H7z" />
        </>
      )}
      {name === "arrow-left" && <path d="m14 6-6 6 6 6M8 12h12" />}
      {name === "arrow-right" && <path d="m10 6 6 6-6 6M4 12h12" />}
      {name === "users" && (
        <>
          <circle cx="9" cy="8" r="3.5" />
          <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
          <path d="M16.5 5a3.5 3.5 0 0 1 0 6.6" />
          <path d="M21.5 20a6 6 0 0 0-5-5.9" />
        </>
      )}
      {name === "hourglass" && (
        <>
          <path d="M6 3h12M6 21h12M7 3v4c0 2 3 3 5 5-2 2-5 3-5 5v4M17 3v4c0 2-3 3-5 5 2 2 5 3 5 5v4" />
          <path d="m9 17 3-3 3 3" />
        </>
      )}
      {name === "tick" && <path d="m4 12 5 5L20 6" />}
      {name === "home" && (
        <>
          <path
            fill="currentColor"
            stroke="none"
            d="m3 10 9-7 9 7v11h-6v-7H9v7H3Z"
          />
        </>
      )}
      {name === "payment-card" && (
        <>
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="M3 10h18M7 15h4" />
        </>
      )}
      {name === "banknote" && (
        <>
          <rect x="2" y="5" width="20" height="14" rx="2" />
          <circle cx="12" cy="12" r="3" />
          <path d="M6 9h.01M18 15h.01" />
        </>
      )}
      {name === "line-chart" && (
        <>
          <path d="M4 3v17h17M7 14l4-5 4 3 5-7" />
        </>
      )}
      {name === "reminder" && (
        <>
          <path d="M6 3h9l3 3v15l-4-3-4 3-4-3V3Z" />
          <path d="M14 3v5h4" />
        </>
      )}
      {name === "calendar" && (
        <>
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <path d="M3 10h18M7 3v4M17 3v4" />
        </>
      )}
      {name === "search" && (
        <>
          <circle cx="10.5" cy="10.5" r="6.5" />
          <path d="m16 16 5 5" />
        </>
      )}
    </svg>
  );
}
