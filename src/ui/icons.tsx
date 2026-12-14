/**
 * Line icons drawn on a 20-unit grid with a 1.6 stroke and round ends, in the spirit of SF Symbols.
 * They take their colour from the text around them.
 */
import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 20, children, ...rest }: P) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  );
}

export const IconScreen = (p: P) => (
  <Svg {...p}>
    <rect x="2.5" y="3.5" width="15" height="10" rx="2" />
    <path d="M7.5 17h5M10 13.5V17" />
  </Svg>
);

export const IconRegion = (p: P) => (
  <Svg {...p}>
    <path d="M3 7V5a2 2 0 0 1 2-2h2M13 3h2a2 2 0 0 1 2 2v2M17 13v2a2 2 0 0 1-2 2h-2M7 17H5a2 2 0 0 1-2-2v-2" />
  </Svg>
);

export const IconWindow = (p: P) => (
  <Svg {...p}>
    <rect x="2.5" y="3.5" width="15" height="13" rx="2.2" />
    <path d="M2.5 7.5h15" />
    <circle cx="5.2" cy="5.5" r="0.35" fill="currentColor" />
    <circle cx="7" cy="5.5" r="0.35" fill="currentColor" />
  </Svg>
);

export const IconCamera = (p: P) => (
  <Svg {...p}>
    <path d="M3 7.2a1.7 1.7 0 0 1 1.7-1.7h1.6l1.2-1.8h5l1.2 1.8h1.6A1.7 1.7 0 0 1 17 7.2v7.1a1.7 1.7 0 0 1-1.7 1.7H4.7A1.7 1.7 0 0 1 3 14.3Z" />
    <circle cx="10" cy="10.6" r="2.9" />
  </Svg>
);

export const IconMic = (p: P) => (
  <Svg {...p}>
    <rect x="7.3" y="2.5" width="5.4" height="9.5" rx="2.7" />
    <path d="M4.5 9.5a5.5 5.5 0 0 0 11 0M10 15v2.5" />
  </Svg>
);

export const IconMicOff = (p: P) => (
  <Svg {...p}>
    <path d="M12.7 8.3V5.2a2.7 2.7 0 0 0-5.2-1M7.3 7.3v2a2.7 2.7 0 0 0 4.2 2.2M4.5 9.5a5.5 5.5 0 0 0 9 4.3M15.5 9.5a5.4 5.4 0 0 1-.4 2M10 15v2.5M3 3l14 14" />
  </Svg>
);

export const IconSpeaker = (p: P) => (
  <Svg {...p}>
    <path d="M3.5 8v4h3l4 3.5v-11l-4 3.5Z" />
    <path d="M13.5 7.5a3.5 3.5 0 0 1 0 5M15.6 5.4a6.5 6.5 0 0 1 0 9.2" />
  </Svg>
);

export const IconPointer = (p: P) => (
  <Svg {...p}>
    <path d="M5 3.5 15.5 9l-4.6 1.4L9 15Z" />
    <path d="M11 11.5 14.5 15" />
  </Svg>
);

// Gear outline from Lucide (ISC licence), on its own 24-unit grid.
export const IconGear = ({ size = 20, ...rest }: P) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

export const IconPause = (p: P) => (
  <Svg {...p}>
    <rect x="5.5" y="4" width="3" height="12" rx="1" fill="currentColor" stroke="none" />
    <rect x="11.5" y="4" width="3" height="12" rx="1" fill="currentColor" stroke="none" />
  </Svg>
);

export const IconPlay = (p: P) => (
  <Svg {...p}>
    <path d="M6.5 4.3v11.4a.7.7 0 0 0 1.05.6l9.2-5.7a.7.7 0 0 0 0-1.2l-9.2-5.7a.7.7 0 0 0-1.05.6Z" fill="currentColor" stroke="none" />
  </Svg>
);

export const IconStop = (p: P) => (
  <Svg {...p}>
    <rect x="4.5" y="4.5" width="11" height="11" rx="2.6" fill="currentColor" stroke="none" />
  </Svg>
);

export const IconFolder = (p: P) => (
  <Svg {...p}>
    <path d="M2.8 6V4.8a1.3 1.3 0 0 1 1.3-1.3h3.4l1.6 1.8h6.8a1.3 1.3 0 0 1 1.3 1.3V15a1.5 1.5 0 0 1-1.5 1.5H4.3A1.5 1.5 0 0 1 2.8 15Z" />
    <path d="M2.8 8h14.4" />
  </Svg>
);

export const IconPen = (p: P) => (
  <Svg {...p}>
    <path d="M13.3 3.7a1.9 1.9 0 0 1 2.7 2.7L7 15.4l-3.6.9.9-3.6Z" />
    <path d="m12 5 3 3" />
  </Svg>
);

export const IconCopy = (p: P) => (
  <Svg {...p}>
    <rect x="6.5" y="6.5" width="10" height="10" rx="2" />
    <path d="M13.5 6.5V5a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 5v7A1.5 1.5 0 0 0 5 13.5h1.5" />
  </Svg>
);

export const IconTrash = (p: P) => (
  <Svg {...p}>
    <path d="M3.5 5.5h13M8 5.5V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M5 5.5l.8 10.3a1.5 1.5 0 0 0 1.5 1.4h5.4a1.5 1.5 0 0 0 1.5-1.4L15 5.5" />
  </Svg>
);

export const IconClose = (p: P) => (
  <Svg {...p}>
    <path d="M5.5 5.5l9 9M14.5 5.5l-9 9" />
  </Svg>
);

export const IconCheck = (p: P) => (
  <Svg {...p}>
    <path d="M4.5 10.5 8.2 14l7.3-8" />
  </Svg>
);

export const IconClock = (p: P) => (
  <Svg {...p}>
    <circle cx="10" cy="10" r="7" />
    <path d="M10 6v4l2.6 1.6" />
  </Svg>
);

export const IconArrow = (p: P) => (
  <Svg {...p}>
    <path d="M4 16 16 4M8 4h8v8" />
  </Svg>
);

export const IconRect = (p: P) => (
  <Svg {...p}>
    <rect x="3.5" y="5" width="13" height="10" rx="1.6" />
  </Svg>
);

export const IconEllipse = (p: P) => (
  <Svg {...p}>
    <ellipse cx="10" cy="10" rx="7" ry="5.3" />
  </Svg>
);

export const IconText = (p: P) => (
  <Svg {...p}>
    <path d="M4.5 5V3.8h11V5M10 3.8v12.4M7.8 16.2h4.4" />
  </Svg>
);

export const IconHighlight = (p: P) => (
  <Svg {...p}>
    <path d="m11.5 4 4.5 4.5-6.5 6.5H5v-4.5Z" />
    <path d="M3 17h14" />
  </Svg>
);

export const IconBlur = (p: P) => (
  <Svg {...p}>
    <circle cx="6" cy="6" r="1" fill="currentColor" stroke="none" />
    <circle cx="10" cy="6" r="1.3" fill="currentColor" stroke="none" />
    <circle cx="14" cy="6" r="1" fill="currentColor" stroke="none" />
    <circle cx="6" cy="10" r="1.3" fill="currentColor" stroke="none" />
    <circle cx="10" cy="10" r="1.7" fill="currentColor" stroke="none" />
    <circle cx="14" cy="10" r="1.3" fill="currentColor" stroke="none" />
    <circle cx="6" cy="14" r="1" fill="currentColor" stroke="none" />
    <circle cx="10" cy="14" r="1.3" fill="currentColor" stroke="none" />
    <circle cx="14" cy="14" r="1" fill="currentColor" stroke="none" />
  </Svg>
);

export const IconStep = (p: P) => (
  <Svg {...p}>
    <circle cx="10" cy="10" r="7" />
    <path d="M9 7.6 10.4 6.6V13.4" />
  </Svg>
);

export const IconSpotlight = (p: P) => (
  <Svg {...p}>
    <rect x="2.5" y="3.5" width="15" height="13" rx="2" strokeOpacity={0.45} />
    <circle cx="10" cy="10" r="3.6" />
  </Svg>
);

export const IconZoom = (p: P) => (
  <Svg {...p}>
    <circle cx="8.8" cy="8.8" r="5.3" />
    <path d="m12.8 12.8 3.7 3.7M8.8 6.8v4M6.8 8.8h4" />
  </Svg>
);

export const IconUndo = (p: P) => (
  <Svg {...p}>
    <path d="M7.5 5 4 8.5 7.5 12" />
    <path d="M4 8.5h8a4 4 0 0 1 0 8H9" />
  </Svg>
);

export const IconRedo = (p: P) => (
  <Svg {...p}>
    <path d="M12.5 5 16 8.5 12.5 12" />
    <path d="M16 8.5H8a4 4 0 0 0 0 8h3" />
  </Svg>
);

export const IconPin = (p: P) => (
  <Svg {...p}>
    <path d="M12.3 3.2 16.8 7.7l-2.4.9-2.6 2.6.2 3.4-1.3 1.3-6.7-6.7L5.3 7.9l3.4.2 2.6-2.6Z" />
    <path d="m6.6 13.4-3.4 3.4" />
  </Svg>
);

export const IconDownload = (p: P) => (
  <Svg {...p}>
    <path d="M10 3.5v9M6.2 9 10 12.8 13.8 9M4 16.5h12" />
  </Svg>
);

export const IconScissors = (p: P) => (
  <Svg {...p}>
    <circle cx="5.5" cy="6" r="2.3" />
    <circle cx="5.5" cy="14" r="2.3" />
    <path d="M7.4 7.3 16.5 15M7.4 12.7 16.5 5" />
  </Svg>
);

export const IconKeyboard = (p: P) => (
  <Svg {...p}>
    <rect x="2.5" y="5" width="15" height="10" rx="2" />
    <path d="M5.5 8h.01M8.5 8h.01M11.5 8h.01M14.5 8h.01M6.5 12h7" />
  </Svg>
);

export const IconSelect = (p: P) => (
  <Svg {...p}>
    <path d="M5 3.5l9.5 6-4.2 1.1 2.6 4.6-1.8 1-2.6-4.6L5 14.5z" />
  </Svg>
);

export const IconLine = (p: P) => (
  <Svg {...p}>
    <path d="M4 16L16 4" />
  </Svg>
);

export const IconShare = (p: P) => (
  <Svg {...p}>
    <path d="M10 12.5V3M6.5 6.5L10 3l3.5 3.5M4.5 10.5v4a2 2 0 002 2h7a2 2 0 002-2v-4" />
  </Svg>
);

export const IconFilm = (p: P) => (
  <Svg {...p}>
    <rect x="3" y="4" width="14" height="12" rx="2" />
    <path d="M3 8h14M3 12h14M7 4v12M13 4v12" />
  </Svg>
);

export const IconSearch = (p: P) => (
  <Svg {...p}>
    <circle cx="9" cy="9" r="5" />
    <path d="M13 13l3.5 3.5" />
  </Svg>
);

/** Text found in a picture: lines of text inside viewfinder corners. */
export const IconScanText = (p: P) => (
  <Svg {...p}>
    <path d="M3 6.5V5a2 2 0 0 1 2-2h1.5M13.5 3H15a2 2 0 0 1 2 2v1.5M17 13.5V15a2 2 0 0 1-2 2h-1.5M6.5 17H5a2 2 0 0 1-2-2v-1.5M6.5 7.5h7M6.5 10h7M6.5 12.5h4" />
  </Svg>
);
