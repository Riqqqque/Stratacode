import { useId } from "react";
import "./ContourCloud.css";

export function ContourCloud() {
  const contour = useId();
  const href = `#${contour}`;
  return (
    <svg
      aria-hidden="true"
      className="stratacode-contour pointer-events-none mb-2 h-auto shrink-0 select-none"
      viewBox="-210 -79 420 158"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <defs>
        <path
          id={contour}
          pathLength="100"
          d="M-34 28 C-68 28 -70 -15 -40 -18 C-31 -51 17 -55 29 -21 C65 -25 73 28 38 28 Z"
        />
      </defs>
      <g transform="translate(0 10)">
        <g className="contour-rings stroke-[#157b70] dark:stroke-[#64cbd7]" strokeWidth=".78">
          <use href={href} transform="scale(1.116 1.102)" opacity=".418" />
          <use href={href} transform="scale(1.232 1.204)" opacity=".356" />
          <use href={href} transform="scale(1.348 1.306)" opacity=".294" />
          <use href={href} transform="scale(1.464 1.408)" opacity=".232" />
          <use href={href} transform="scale(1.580 1.510)" opacity=".170" />
          <use href={href} transform="scale(1.696 1.612)" opacity=".108" />
          <use href={href} transform="scale(1.812 1.714)" opacity=".046" />
        </g>
        <use
          href={href}
          className="stroke-[#157b70] dark:stroke-[#a0f4e6]"
          strokeWidth="3.5"
          fill="#060b0e"
        />
        <use href={href} className="contour-sweep" stroke="#fff" strokeWidth="3.8" />
        <g transform="translate(0 -2)">
          <path d="M-16 -13 -2 0 -16 13" stroke="#f5fffd" strokeWidth="6" />
          <g fill="#84f4db">
            <circle cx="14" cy="-8" r="4.6" />
            <path d="M10 7a4.6 4.6 0 1 1 9 1q-1 9-9 11l-1-3q4-3 4-5a5 5 0 0 1-3-4Z" />
          </g>
        </g>
        <g className="contour-pulses" stroke="#bcfff1" strokeWidth="2.6">
          <path pathLength="100" d="M-122 42H-37 Q-16 42 -16 11 L-2 -2" />
          <path pathLength="100" d="M122 -22H48 Q14 -22 14 -10" />
          <path pathLength="100" d="M113 38H51 Q14 38 14 5" />
        </g>
      </g>
    </svg>
  );
}
