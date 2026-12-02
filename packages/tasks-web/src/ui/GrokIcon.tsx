/** Grok's mark: a ring cut by a slash. */
export function GrokIcon(props: { readonly className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      className={props.className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="7.5" />
      <path d="M5 19 19 5" />
    </svg>
  );
}
