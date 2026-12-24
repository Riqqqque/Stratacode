import type { SVGProps } from "react";
import { cn } from "~/lib/utils";

export function StratacodeMark({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 144 144"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("text-[#157b70] dark:text-[#86efdc]", className)}
      aria-hidden="true"
      {...props}
    >
      <path
        d="M40 116C2 116 0 61 34 57C43 15 101 12 109 58C146 59 144 116 105 116Z"
        stroke="currentColor"
        strokeWidth="9"
      />
      <g transform="translate(72 78) scale(0.84)">
        <path
          d="M-21 -14L-6 0L-21 14"
          stroke="currentColor"
          className="dark:stroke-[#f6faff]"
          strokeWidth="9.5"
        />
        <g fill="currentColor">
          <circle cx="16" cy="-9" r="6" />
          <path d="M10 8a6 6 0 1 1 12 0q0 11-10 15l-3-4q6-4 6-6a6 6 0 0 1-5-5Z" />
        </g>
      </g>
    </svg>
  );
}
