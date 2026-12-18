export function CacheLogoMark({ className = 'h-6 w-6' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="3"
        y="3"
        width="22"
        height="22"
        rx="7.5"
        stroke="currentColor"
        strokeWidth="2.1"
      />
      <path
        d="M17.8 11.1A4.8 4.8 0 1 0 17.8 16.9"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <circle cx="19.2" cy="14" r="1.4" fill="currentColor" />
    </svg>
  );
}
