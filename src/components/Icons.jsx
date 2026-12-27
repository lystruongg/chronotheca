export function Icon({ name, size = 18, className = '', filled = false }) {
  const props = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: filled ? 'currentColor' : 'none',
    stroke: 'currentColor',
    strokeWidth: 1.85,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    className,
    'aria-hidden': true,
  }

  switch (name) {
    case 'film':
      return (
        <svg {...props}>
          <rect x="2" y="3" width="20" height="18" rx="2.5" />
          <path d="M7 3v18M17 3v18M2 9h5M2 15h5M17 9h5M17 15h5" />
        </svg>
      )
    case 'timeline':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3.5 2" />
        </svg>
      )
    case 'play':
      return (
        <svg {...props} fill="currentColor" stroke="none">
          <path d="M7 4.8a1 1 0 0 1 1.52-.85l11.2 7.2a1 1 0 0 1 0 1.7l-11.2 7.2A1 1 0 0 1 7 19.2V4.8Z" />
        </svg>
      )
    case 'pause':
      return (
        <svg {...props} fill="currentColor" stroke="none">
          <rect x="6" y="4" width="4.5" height="16" rx="1.2" />
          <rect x="13.5" y="4" width="4.5" height="16" rx="1.2" />
        </svg>
      )
    case 'heart':
      return (
        <svg {...props}>
          <path d="M19.5 12.57 12 20l-7.5-7.43A5 5 0 0 1 12 5.64a5 5 0 0 1 7.5 6.93Z" />
        </svg>
      )
    case 'clock':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 1.5" />
        </svg>
      )
    case 'history':
      return (
        <svg {...props}>
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
          <path d="M3 3v5h5" />
          <path d="M12 7v5l3 2" />
        </svg>
      )
    case 'folder':
      return (
        <svg {...props}>
          <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
        </svg>
      )
    case 'collection':
      return (
        <svg {...props}>
          <path d="M4 6h16M4 12h12M4 18h8" />
          <path d="m17 14 4 2.5-4 2.5v-5Z" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'tag':
      return (
        <svg {...props}>
          <path d="M12 2H4a2 2 0 0 0-2 2v8l9.29 9.29a2 2 0 0 0 2.83 0l6.17-6.17a2 2 0 0 0 0-2.83L12 2Z" />
          <circle cx="7" cy="7" r="1.2" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'upload':
      return (
        <svg {...props}>
          <path d="M12 16V4m0 0-4.5 4.5M12 4l4.5 4.5" />
          <path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
        </svg>
      )
    case 'search':
      return (
        <svg {...props}>
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.8-3.8" />
        </svg>
      )
    case 'grid':
      return (
        <svg {...props}>
          <rect x="3" y="3" width="7.5" height="7.5" rx="1.5" />
          <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" />
          <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" />
          <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" />
        </svg>
      )
    case 'list':
      return (
        <svg {...props}>
          <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
        </svg>
      )
    case 'plus':
      return (
        <svg {...props}>
          <path d="M12 5v14M5 12h14" />
        </svg>
      )
    case 'close':
      return (
        <svg {...props}>
          <path d="M18 6 6 18M6 6l12 12" />
        </svg>
      )
    case 'trash':
      return (
        <svg {...props}>
          <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M6 6l1 14a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-14" />
        </svg>
      )
    case 'bookmark':
      return (
        <svg {...props}>
          <path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1Z" />
        </svg>
      )
    case 'subtitles':
      return (
        <svg {...props}>
          <rect x="2" y="5" width="20" height="14" rx="2" />
          <path d="M6 12h4M14 12h4M6 15h8M17 15h1" />
        </svg>
      )
    case 'volume':
      return (
        <svg {...props}>
          <path d="M11 5 6 9H3v6h3l5 4V5Z" />
          <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />
        </svg>
      )
    case 'mute':
      return (
        <svg {...props}>
          <path d="M11 5 6 9H3v6h3l5 4V5Z" />
          <path d="m22 9-6 6M16 9l6 6" />
        </svg>
      )
    case 'fullscreen':
      return (
        <svg {...props}>
          <path d="M8 3H4a1 1 0 0 0-1 1v4M16 3h4a1 1 0 0 1 1 1v4M8 21H4a1 1 0 0 1-1-1v-4M16 21h4a1 1 0 0 0 1-1v-4" />
        </svg>
      )
    case 'theater':
      return (
        <svg {...props}>
          <rect x="2" y="5" width="20" height="14" rx="2" />
          <path d="M6 15h12" />
        </svg>
      )
    case 'pip':
      return (
        <svg {...props}>
          <rect x="2" y="4" width="20" height="16" rx="2" />
          <rect x="11" y="11" width="8" height="6" rx="1" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'star':
      return (
        <svg {...props}>
          <path d="m12 3 2.85 5.77 6.37.93-4.61 4.49 1.09 6.35L12 17.54 6.3 20.54l1.09-6.35-4.61-4.49 6.37-.93L12 3Z" />
        </svg>
      )
    case 'skipBack':
      return (
        <svg {...props}>
          <path d="M11 19 2 12l9-7v14ZM22 19l-9-7 9-7v14Z" />
        </svg>
      )
    case 'skipForward':
      return (
        <svg {...props}>
          <path d="m13 19 9-7-9-7v14ZM2 19l9-7-9-7v14Z" />
        </svg>
      )
    case 'sparkles':
      return (
        <svg {...props}>
          <path d="m12 3 1.8 4.6L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.9L12 3Z" />
          <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15Z" />
        </svg>
      )
    case 'keyboard':
      return (
        <svg {...props}>
          <rect x="2" y="5" width="20" height="14" rx="2" />
          <path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M10 13h.01M14 13h.01M18 13h.01M8 16h8" />
        </svg>
      )
    case 'check':
      return (
        <svg {...props}>
          <path d="m5 12 5 5L20 7" />
        </svg>
      )
    case 'edit':
      return (
        <svg {...props}>
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
        </svg>
      )
    case 'menu':
      return (
        <svg {...props}>
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
      )
    case 'info':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 16v-4M12 8h.01" />
        </svg>
      )
    case 'refresh':
      return (
        <svg {...props}>
          <path d="M21 12a9 9 0 0 1-15.5 6.3L3 16M3 12a9 9 0 0 1 15.5-6.3L21 8" />
          <path d="M21 3v5h-5M3 21v-5h5" />
        </svg>
      )
    case 'sun':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2.5M12 19.5V22M4.93 4.93l1.77 1.77M17.3 17.3l1.77 1.77M2 12h2.5M19.5 12H22M4.93 19.07l1.77-1.77M17.3 6.7l1.77-1.77" />
        </svg>
      )
    case 'moon':
      return (
        <svg {...props}>
          <path d="M21 12.8A8.5 8.5 0 1 1 11.2 3a6.8 6.8 0 0 0 9.8 9.8Z" />
        </svg>
      )
    case 'folderPlus':
      return (
        <svg {...props}>
          <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
          <path d="M12 10.5v5M9.5 13h5" />
        </svg>
      )
    case 'camera':
      return (
        <svg {...props}>
          <path d="M4 7h3l2-2h6l2 2h3a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z" />
          <circle cx="12" cy="13" r="3.5" />
        </svg>
      )
    case 'minimize':
      return (
        <svg {...props}>
          <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M10 14l-7 7" />
        </svg>
      )
    case 'maximize':
      return (
        <svg {...props}>
          <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
        </svg>
      )
    case 'download':
      return (
        <svg {...props}>
          <path d="M12 4v12m0 0-4.5-4.5M12 16l4.5-4.5" />
          <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
        </svg>
      )
    case 'checkSquare':
      return (
        <svg {...props}>
          <rect x="3" y="3" width="18" height="18" rx="4" />
          <path d="m8.5 12 2.5 2.5 4.8-5" />
        </svg>
      )
    case 'grip':
      return (
        <svg {...props}>
          <circle cx="9" cy="6" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="15" cy="6" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="9" cy="12" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="15" cy="12" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="9" cy="18" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="15" cy="18" r="1.2" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'hardDrive':
      return (
        <svg {...props}>
          <path d="M22 12H2" />
          <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11Z" />
          <circle cx="6.5" cy="16" r="1" fill="currentColor" stroke="none" />
          <circle cx="10.5" cy="16" r="1" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'sliders':
      return (
        <svg {...props}>
          <path d="M4 6h16M4 12h16M4 18h16" />
          <circle cx="9" cy="6" r="2" fill="currentColor" stroke="none" />
          <circle cx="15" cy="12" r="2" fill="currentColor" stroke="none" />
          <circle cx="10" cy="18" r="2" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'folderOpen':
      return (
        <svg {...props}>
          <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H3V7Z" />
          <path d="M3 10h18l-1.5 8a2 2 0 0 1-2 1.6H6.5a2 2 0 0 1-2-1.6L3 10Z" />
        </svg>
      )
    case 'copy':
      return (
        <svg {...props}>
          <rect x="9" y="9" width="12" height="12" rx="2.2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
      )
    case 'panelLeft':
      return (
        <svg {...props}>
          <rect x="3" y="4" width="18" height="16" rx="2.5" />
          <path d="M9 4v16" />
        </svg>
      )
    case 'image':
      return (
        <svg {...props}>
          <rect x="3" y="4" width="18" height="16" rx="2.5" />
          <circle cx="8.5" cy="9.5" r="1.5" />
          <path d="m21 15-4.5-4.5a1.5 1.5 0 0 0-2.1 0L6 19" />
        </svg>
      )
    case 'command':
      return (
        <svg {...props}>
          <path d="M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 3 3 0 0 0-3-3Z" />
        </svg>
      )
    case 'smartphone':
      return (
        <svg {...props}>
          <rect x="6" y="2" width="12" height="20" rx="2.5" />
          <path d="M12 18h.01" />
        </svg>
      )
    case 'usb':
      return (
        <svg {...props}>
          <circle cx="10" cy="7" r="1.5" />
          <circle cx="4" cy="20" r="1.5" />
          <path d="M4.7 19.3 19 5M21 3l-3 1 2 2 1-3Z" />
          <path d="M9.26 7.68 5 12l2 5M10 14l5 2 3.5-3.5" />
          <path d="m18 12 1-1 1 1-1 1-1-1Z" />
        </svg>
      )
    default:
      return null
  }
}
