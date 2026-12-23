/**
 * Inline SVG glyphs on a 24 px grid.
 *
 * The set is deliberately small: a new icon is added here, with a name that says what it means, by
 * the phase that needs it. Borrowing a wrong glyph is worse than shipping none, because a familiar
 * shape that means something else is a small lie in the interface.
 *
 * Every icon is decorative: it is `aria-hidden` and carries no label, so the control around it must
 * have its own accessible name.
 */
const iconPaths = {
  dashboard: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.6" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.6" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.6" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.6" />
    </>
  ),
  employees: (
    <>
      <circle cx="9.5" cy="8" r="3.3" />
      <path d="M3.5 20c0-3.3 2.7-6 6-6s6 2.7 6 6" />
      <circle cx="17.5" cy="9.5" r="2.4" />
      <path d="M16.2 14.3c2.5.4 4.3 2.5 4.3 5.2" />
    </>
  ),
  attendance: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.2" />
      <path d="M8 3v4M16 3v4M3.5 10h17" />
      <path d="M9 14.8l2 2 4-4" />
    </>
  ),
  leave: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.2" />
      <path d="M8 3v4M16 3v4M3.5 10h17" />
      <path d="M8.5 14.8h7" />
    </>
  ),
  payroll: (
    <>
      <rect x="2.8" y="6" width="18.4" height="12" rx="2.2" />
      <circle cx="12" cy="12" r="2.6" />
      <path d="M6.4 12h.01M17.6 12h.01" />
    </>
  ),
  recruitment: (
    <>
      <circle cx="10" cy="8" r="3.3" />
      <path d="M4 20c0-3.3 2.7-6 6-6 1.4 0 2.7.5 3.7 1.3" />
      <path d="M18 14.2v5.6M15.2 17h5.6" />
    </>
  ),
  performance: (
    <>
      <path d="M3.5 17.5l5.5-5.5 3.5 3.5 8-8" />
      <path d="M15 7.5h5v5" />
    </>
  ),
  training: (
    <>
      <path d="M12 6.4C10.2 4.9 7.7 4.2 4 4.2v13.6c3.7 0 6.2.7 8 2.2 1.8-1.5 4.3-2.2 8-2.2V4.2c-3.7 0-6.2.7-8 2.2z" />
      <path d="M12 6.4V20" />
    </>
  ),
  workforce: (
    <>
      <rect x="3" y="7.5" width="18" height="12.5" rx="2.2" />
      <path d="M9 7.5V6a2 2 0 012-2h2a2 2 0 012 2v1.5" />
      <path d="M3 13h18" />
    </>
  ),
  office: (
    <>
      <path d="M5 21V4.5A1.5 1.5 0 016.5 3h8A1.5 1.5 0 0116 4.5V21" />
      <path d="M16 9h2.5A1.5 1.5 0 0120 10.5V21" />
      <path d="M3 21h18" />
      <path d="M8.5 7h4M8.5 11h4M8.5 15h4" />
    </>
  ),
  cafeteria: (
    <>
      <path d="M4.5 8h11v5.5a5 5 0 01-5 5h-1a5 5 0 01-5-5z" />
      <path d="M15.5 9.5H17a2.5 2.5 0 010 5h-1.5" />
      <path d="M4 21h12" />
    </>
  ),
  helpdesk: (
    <>
      <path d="M4 13.5a8 8 0 0116 0" />
      <rect x="2.6" y="13" width="3.6" height="5.4" rx="1.6" />
      <rect x="17.8" y="13" width="3.6" height="5.4" rx="1.6" />
      <path d="M19.6 18.4v1.1a2 2 0 01-2 2H13" />
    </>
  ),
  assets: (
    <>
      <path d="M12 3l8 4.4v9.2L12 21l-8-4.4V7.4z" />
      <path d="M4 7.4l8 4.4 8-4.4M12 11.8V21" />
    </>
  ),
  facilities: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 3v2.4M12 18.6V21M4.2 7.5l2.1 1.2M17.7 15.3l2.1 1.2M4.2 16.5l2.1-1.2M17.7 8.7l2.1-1.2" />
    </>
  ),
  meetings: (
    <>
      <rect x="2.8" y="7" width="12.4" height="10" rx="2.2" />
      <path d="M15.2 11.2l5.4-2.7v7.4l-5.4-2.7z" />
    </>
  ),
  visitors: (
    <>
      <rect x="3.5" y="4" width="17" height="16" rx="2.2" />
      <circle cx="12" cy="10" r="2.4" />
      <path d="M8.2 17c0-2.1 1.7-3.8 3.8-3.8s3.8 1.7 3.8 3.8" />
    </>
  ),
  parking: (
    <>
      <path d="M4 16.5v-3.8l1.9-4.4A2 2 0 017.7 7h8.6a2 2 0 011.8 1.3l1.9 4.4v3.8" />
      <path d="M4 12.7h16" />
      <circle cx="7.5" cy="17.4" r="1.7" />
      <circle cx="16.5" cy="17.4" r="1.7" />
    </>
  ),
  grievances: (
    <>
      <path d="M6 21V4" />
      <path d="M6 4.5h11l-2.2 4 2.2 4H6" />
    </>
  ),
  announcements: (
    <>
      <path d="M4 10.2v3.6a1.6 1.6 0 001.6 1.6h1.9L16 20V4L7.5 8.6H5.6A1.6 1.6 0 004 10.2z" />
      <path d="M18.5 9.2a4 4 0 010 5.6" />
    </>
  ),
  reports: (
    <>
      <path d="M4 20h16" />
      <rect x="5" y="12" width="3.6" height="5.5" rx="1.2" />
      <rect x="10.2" y="8.5" width="3.6" height="9" rx="1.2" />
      <rect x="15.4" y="5" width="3.6" height="12.5" rx="1.2" />
    </>
  ),
  ai: (
    <>
      <path d="M11 3.5l1.6 4.4 4.4 1.6-4.4 1.6L11 15.5l-1.6-4.4L5 9.5l4.4-1.6z" />
      <path d="M17.6 14.8l.8 2.1 2.1.8-2.1.8-.8 2.1-.8-2.1-2.1-.8 2.1-.8z" />
    </>
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.2" />
      <path d="M15.6 15.6L20 20" />
    </>
  ),
  bell: (
    <>
      <path d="M6.5 10a5.5 5.5 0 0111 0c0 4 1.5 5.5 1.5 5.5H5S6.5 14 6.5 10z" />
      <path d="M10.2 18.4a2 2 0 003.6 0" />
    </>
  ),
  chevronDown: <path d="M6.5 9.5L12 15l5.5-5.5" />,
  close: <path d="M6.2 6.2l11.6 11.6M17.8 6.2L6.2 17.8" />,
  chevronRight: <path d="M9.5 6.5L15 12l-5.5 5.5" />,
  chevronLeft: <path d="M14.5 6.5L9 12l5.5 5.5" />,
  check: <path d="M4.8 12.6l4.8 4.8L19.2 6.8" />,
  alertCircle: (
    <>
      <circle cx="12" cy="12" r="8.4" />
      <path d="M12 7.8v5.1" />
      <path d="M12 16.1h.01" />
    </>
  ),
  infoCircle: (
    <>
      <circle cx="12" cy="12" r="8.4" />
      <path d="M12 11.1v5.1" />
      <path d="M12 7.9h.01" />
    </>
  ),
  inbox: (
    <>
      <path d="M3.6 13.6h3.9l1.4 2.4h6.2l1.4-2.4h3.9" />
      <path d="M5.7 5.4h12.6l2.1 8.2v5H3.6v-5z" />
    </>
  ),
  moreHorizontal: (
    <>
      <circle cx="6" cy="12" r="1.3" />
      <circle cx="12" cy="12" r="1.3" />
      <circle cx="18" cy="12" r="1.3" />
    </>
  ),
  logout: (
    <>
      <path d="M9.6 4.6H6.2A1.6 1.6 0 004.6 6.2v11.6a1.6 1.6 0 001.6 1.6h3.4" />
      <path d="M15.2 8.4L18.8 12l-3.6 3.6" />
      <path d="M18.6 12H9.6" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="3.4" />
      <path d="M5.2 20c0-3.6 3.1-6.3 6.8-6.3s6.8 2.7 6.8 6.3" />
    </>
  ),
  key: (
    <>
      <circle cx="8.6" cy="12" r="3.4" />
      <path d="M12 12h8.3" />
      <path d="M17.2 12v3.1" />
      <path d="M20.3 12v2.3" />
    </>
  ),
  arrowUp: (
    <>
      <path d="M12 19.2V5" />
      <path d="M6.6 10.4L12 5l5.4 5.4" />
    </>
  ),
  arrowDown: (
    <>
      <path d="M12 4.8V19" />
      <path d="M6.6 13.6L12 19l5.4-5.4" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3.8l6.9 2.5v6.1c0 3.9-2.9 6.8-6.9 7.8-4-1-6.9-3.9-6.9-7.8V6.3z" />
      <path d="M9.1 12l2.1 2.1 3.9-4.2" />
    </>
  ),
  refresh: (
    <>
      <path d="M19.8 12a7.8 7.8 0 11-2.5-5.7" />
      <path d="M19.8 5.4V12h-6.4" />
    </>
  ),
  grid: (
    <>
      <rect x="3.6" y="3.6" width="7.2" height="7.2" rx="1.4" />
      <rect x="13.2" y="3.6" width="7.2" height="4.6" rx="1.4" />
      <rect x="3.6" y="13.2" width="7.2" height="7.2" rx="1.4" />
      <rect x="13.2" y="10.6" width="7.2" height="9.8" rx="1.4" />
    </>
  ),
}

function Icon({ name, className = 'icon', size = 20, ...rest }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {iconPaths[name] ?? iconPaths.dashboard}
    </svg>
  )
}

export default Icon
