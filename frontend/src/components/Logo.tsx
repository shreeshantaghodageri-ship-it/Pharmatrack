export function PharmaTreckLogo({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-teal-700/20 bg-teal-700 text-white dark:border-teal-500/30 dark:bg-teal-600">
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className="text-white"
        >
          <path
            d="M12 2.5L4.5 5.5V11.5C4.5 16.3 7.7 20.6 12 22C16.3 20.6 19.5 16.3 19.5 11.5V5.5L12 2.5Z"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path
            d="M12 8.2V15.8M8.2 12H15.8"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
        </svg>
      </div>
      {!compact && (
        <div className="min-w-0 leading-tight">
          <div className="truncate text-sm font-semibold tracking-tight text-slate-900 dark:text-white">
            Pharma Treck
          </div>
          <div className="truncate text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Intelligent Pharmaceutical Logistics and Security
          </div>
        </div>
      )}
    </div>
  );
}

