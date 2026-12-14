/**
 * Hand-drawn 24px stroke icon set. No emoji, no icon font, no runtime dependency.
 */
type IconProps = React.SVGProps<SVGSVGElement> & { size?: number };

function Icon({ size = 24, children, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

export const PillIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="2.5" y="8.5" width="19" height="7" rx="3.5" transform="rotate(-35 12 12)" />
    <path d="M8.2 15.8 15.8 8.2" />
  </Icon>
);

export const LeafIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 20c0-8 5-14 16-15 0 10-5 15-13 15H4Z" />
    <path d="M4 20c3-5 7-8 12-9.5" />
  </Icon>
);

export const DropIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 3.5c3.5 4 6 7 6 10a6 6 0 1 1-12 0c0-3 2.5-6 6-10Z" />
    <path d="M9.5 14.5a2.5 2.5 0 0 0 2.5 2.5" />
  </Icon>
);

export const SparkIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18" />
  </Icon>
);

export const SnackIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M7 3h10l1.5 5.5L17 21H7L5.5 8.5 7 3Z" />
    <path d="M9 9.5h6M9.5 13.5h5" />
  </Icon>
);

export const BasketIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5.8 9.4h12.4a1.5 1.5 0 0 1 1.5 1.5l-1.2 7.6a2.4 2.4 0 0 1-2.4 2H7.9a2.4 2.4 0 0 1-2.4-2l-1.2-7.6a1.5 1.5 0 0 1 1.5-1.5Z" />
    <path d="M7.6 9.4c0-3.1 1.8-5 4.4-5s4.4 1.9 4.4 5" />
  </Icon>
);

export const GridIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="2" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
    <rect x="13.5" y="13.5" width="7" height="7" rx="2" />
  </Icon>
);

export const FlameIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 21c3.8 0 6.4-2.4 6.4-5.8 0-2.6-1.5-4.5-3.2-6.2-.4 1.5-1.2 2.6-2.3 3.4.1-3.2-1.3-5.8-4.1-7.9.2 3-2.3 4.6-2.3 8.1C6.5 17.8 8.7 21 12 21Z" />
    <path d="M12 21c-1.8 0-3-1.4-3-3.2 0-1.5 1-2.6 3-4.8 2 2.2 3 3.3 3 4.8 0 1.8-1.2 3.2-3 3.2Z" />
  </Icon>
);

export const ReceiptIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M6 3.5h12v17l-2.4-1.6-1.6 1.6-2-1.6-2 1.6-1.6-1.6L6 20.5v-17Z" />
    <path d="M9 8h6M9 11.5h6M9 15h3.5" />
  </Icon>
);

export const GiftIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="8.5" width="17" height="4" rx="1.2" />
    <path d="M5 12.5V20h14v-7.5M12 8.5V20" />
    <path d="M12 8.5C10.8 5.5 9.6 4 7.9 4a2.2 2.2 0 0 0 0 4.5H12ZM12 8.5c1.2-3 2.4-4.5 4.1-4.5a2.2 2.2 0 0 1 0 4.5H12Z" />
  </Icon>
);

export const DownloadIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 3.5v11M7.5 10.5 12 15l4.5-4.5" />
    <path d="M4.5 16.5v2a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-2" />
  </Icon>
);

export const UploadIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 15V4M7.5 8.5 12 4l4.5 4.5" />
    <path d="M4.5 16.5v2a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-2" />
  </Icon>
);

export const SearchIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m16 16 4.5 4.5" />
  </Icon>
);

export const CartIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3 4h2.1l2.35 10.3A2 2 0 0 0 9.4 16h8.7a2 2 0 0 0 1.95-1.55L21.5 8H5.6" />
    <path d="M9 16v1.5M18 16v1.5" />
    <circle cx="9.4" cy="20" r="1.25" />
    <circle cx="18" cy="20" r="1.25" />
  </Icon>
);

export const PlusIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
);

export const MinusIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5 12h14" />
  </Icon>
);

export const CloseIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m6 6 12 12M18 6 6 18" />
  </Icon>
);

export const ArrowRightIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 12h16M14 6l6 6-6 6" />
  </Icon>
);

export const PhoneIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M6.5 3.5h3l1.5 4-2 1.5a12 12 0 0 0 6 6l1.5-2 4 1.5v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4.5 5.7 2 2 0 0 1 6.5 3.5Z" />
  </Icon>
);

export const ClockIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </Icon>
);

export const PinIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 21s6.5-6 6.5-11a6.5 6.5 0 1 0-13 0C5.5 15 12 21 12 21Z" />
    <circle cx="12" cy="10" r="2.4" />
  </Icon>
);

export const ShieldIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3Z" />
    <path d="m9 12 2 2 4-4" />
  </Icon>
);

export const CheckIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m5 12.5 4.5 4.5L19 7" />
  </Icon>
);

export const AlertIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 4 2.8 20h18.4L12 4Z" />
    <path d="M12 10v4M12 17.2v.1" />
  </Icon>
);

export const TrashIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13" />
  </Icon>
);

export const UserIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="8.1" r="3.5" />
    <path d="M4.7 20a7.3 7.3 0 0 1 14.6 0" />
  </Icon>
);

export const SunIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M19 5l-1.5 1.5M6.5 17.5 5 19" />
  </Icon>
);

export const MoonIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" />
  </Icon>
);

export const MenuIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </Icon>
);

export const HomeIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3.8 10.9 12 3.8l8.2 7.1" />
    <path d="M5.9 9.4v9a2.4 2.4 0 0 0 2.4 2.4h7.4a2.4 2.4 0 0 0 2.4-2.4v-9" />
    <path d="M9.8 20.8v-4.9a1.4 1.4 0 0 1 1.4-1.4h1.6a1.4 1.4 0 0 1 1.4 1.4v4.9" />
  </Icon>
);

export const TagIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12.5 3.5H20V11l-8.8 8.8a2 2 0 0 1-2.8 0L3.4 14a2 2 0 0 1 0-2.8L12.5 3.5Z" />
    <circle cx="16.6" cy="6.6" r="1.2" />
  </Icon>
);

export const GuardIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 3 5 6v5.5c0 4.2 2.8 7.3 7 8.5 4.2-1.2 7-4.3 7-8.5V6l-7-3Z" />
    <path d="M9.5 12.2 11.2 14l3.3-3.5" />
  </Icon>
);

export const CameraIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3.5 8.5h3l1.5-2h8l1.5 2h3v10h-17v-10Z" />
    <circle cx="12" cy="13.5" r="3.2" />
  </Icon>
);

export const ArrowLeftIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M19 12H5" />
    <path d="m11 18-6-6 6-6" />
  </Icon>
);

export const TruckIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="2.8" y="6.5" width="11.2" height="9.5" rx="2" />
    <path d="M14 9.4h2.6a2.4 2.4 0 0 1 1.9.9l1.9 2.6a2.2 2.2 0 0 1 .4 1.3v1.8H14" />
    <circle cx="7.2" cy="18" r="2" />
    <circle cx="17.2" cy="18" r="2" />
  </Icon>
);

export const SlidersIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 7h5M13 7h7M4 17h9M17 17h3" />
    <circle cx="11" cy="7" r="2" />
    <circle cx="15" cy="17" r="2" />
    <path d="M4 12h16" />
    <circle cx="8" cy="12" r="2" />
  </Icon>
);

export const ChartIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 4v16h16" />
    <path d="m7 15 3.5-4 3 2.5L18 8" />
    <circle cx="7" cy="15" r="0.8" fill="currentColor" />
    <circle cx="18" cy="8" r="0.8" fill="currentColor" />
  </Icon>
);

export const PaletteIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.4 0 2.1-.9 2.1-2 0-.8-.4-1.4-.4-2.1 0-1.1.9-2 2-2h1.8c1.8 0 3-1.2 3-3A8.5 8.5 0 0 0 12 3.5Z" />
    <circle cx="7.5" cy="11" r="1" fill="currentColor" />
    <circle cx="10" cy="7.5" r="1" fill="currentColor" />
    <circle cx="14.5" cy="7" r="1" fill="currentColor" />
  </Icon>
);

export const BoxIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4.65 7.22 10.95 3.78Q12 3.2 13.05 3.78l6.3 3.44Q20.4 7.8 20.4 9v6Q20.4 16.2 19.35 16.78l-6.3 3.44Q12 20.8 10.95 20.22l-6.3-3.44Q3.6 16.2 3.6 15V9Q3.6 7.8 4.65 7.22Z" />
    <path d="M4.4 8.2 12 12.4l7.6-4.2" />
    <path d="M10.9 4.2v8.1M13.1 4.2v8.1" />
    <path d="m9.2 15.8 1.8 1.8 3.7-4" />
  </Icon>
);

export const UsersIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="9" cy="8" r="3" />
    <path d="M3.5 20c.9-3.2 2.8-5 5.5-5s4.6 1.8 5.5 5" />
    <path d="M15.5 5.4a3 3 0 0 1 0 5.2M17.5 15c1.6.6 2.6 2.3 3 5" />
  </Icon>
);

export const ClipboardIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="5" y="4.5" width="14" height="16" rx="2" />
    <path d="M9 4.5V3h6v1.5M8.5 10h7M8.5 13.5h7M8.5 17h4" />
  </Icon>
);

export const MegaphoneIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 10v4h3l8 4V6L7 10H4Z" />
    <path d="M18 9a4 4 0 0 1 0 6" />
    <path d="M7 14v4.5a1.5 1.5 0 0 0 3 0V15" />
  </Icon>
);

export const LockIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="5" y="10" width="14" height="10" rx="2" />
    <path d="M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10" />
    <path d="M12 14v2.5" />
  </Icon>
);

export const HeartIcon = ({ filled = false, ...p }: IconProps & { filled?: boolean }) => (
  <Icon {...p}>
    <path
      d="M12 20.2 4.9 13a4.6 4.6 0 0 1 0-6.5 4.5 4.5 0 0 1 6.4 0l.7.7.7-.7a4.5 4.5 0 0 1 6.4 0 4.6 4.6 0 0 1 0 6.5L12 20.2Z"
      fill={filled ? "currentColor" : "none"}
    />
  </Icon>
);

export const ShareIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="6" cy="12" r="2.2" />
    <circle cx="17.5" cy="6" r="2.2" />
    <circle cx="17.5" cy="18" r="2.2" />
    <path d="m8 11 7.5-4M8 13l7.5 4" />
  </Icon>
);

export const StarIcon = ({ filled = true, ...p }: IconProps & { filled?: boolean }) => (
  <Icon {...p}>
    <path
      d="m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8L12 3.6Z"
      fill={filled ? "currentColor" : "none"}
    />
  </Icon>
);

export const BellIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M18 9a6 6 0 1 0-12 0c0 5-2 6-2 6h16s-2-1-2-6" />
    <path d="M10 19a2 2 0 0 0 4 0" />
  </Icon>
);

export const MedicineBottleIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M9.5 3.5h5v2.2h-5z" />
    <path d="M8.2 5.7h7.6a1.6 1.6 0 0 1 1.6 1.6v11.1a2 2 0 0 1-2 2H8.6a2 2 0 0 1-2-2V7.3a1.6 1.6 0 0 1 1.6-1.6Z" />
    <path d="M12 10.4v5.4M9.3 13.1h5.4" />
  </Icon>
);

export const PulseIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 20.2 4.9 13a4.6 4.6 0 0 1 0-6.5 4.5 4.5 0 0 1 6.4 0l.7.7.7-.7a4.5 4.5 0 0 1 6.4 0 4.6 4.6 0 0 1 0 6.5L12 20.2Z" />
    <path d="M6 12h2.8l1.4-2.2 2 4.6 1.4-2.4H18" />
  </Icon>
);

export const GlowDropIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M10.8 4.3c3.1 3.5 5.2 6.1 5.2 8.7a5.2 5.2 0 1 1-10.4 0c0-2.6 2.1-5.2 5.2-8.7Z" />
    <path d="M8.7 13.4a2.1 2.1 0 0 0 2.1 2.1" />
    <path d="M18.4 3.6v2.8M17 5h2.8" />
  </Icon>
);

export const GroomingIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M7 3.5v5.3M10 3.5v5.3M13 3.5v5.3M16 3.5v5.3M19 3.5v5.3" />
    <path d="M5 8.8h14v3a7 7 0 0 1-14 0v-3Z" />
  </Icon>
);

export const DrinkCupIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M7 8h10l-1.2 10.4a2 2 0 0 1-2 1.6h-3.6a2 2 0 0 1-2-1.6L7 8Z" />
    <path d="M6 8h12M14.2 3.5 12.3 8" />
    <path d="M10 12.2h4" />
  </Icon>
);

export const EssentialsBagIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5.2 8.5h13.6l-.9 11a2 2 0 0 1-2 1.9H8.1a2 2 0 0 1-2-1.9l-.9-11Z" />
    <path d="M9 8.5V6.2a3 3 0 0 1 6 0v2.3" />
    <path d="M9.5 13.2h5" />
  </Icon>
);

export const CATEGORY_ICONS: Record<string, (p: IconProps) => React.ReactElement> = {
  "medicines-otc": PillIcon,
  "health-wellness": LeafIcon,
  skincare: DropIcon,
  "personal-care": SparkIcon,
  "snacks-drinks": SnackIcon,
  "daily-needs": BasketIcon,
};

/** Richer storefront glyphs for the category rail and home tiles. */
export const CATEGORY_GLYPHS: Record<string, (p: IconProps) => React.ReactElement> = {
  "medicines-otc": MedicineBottleIcon,
  "health-wellness": PulseIcon,
  skincare: GlowDropIcon,
  "personal-care": GroomingIcon,
  "snacks-drinks": DrinkCupIcon,
  "daily-needs": EssentialsBagIcon,
};
