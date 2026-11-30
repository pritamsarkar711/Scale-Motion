import {
  Activity,
  AlignLeft,
  Sun,
  Radio,
  Mountain,
  Flower2,
  Flame,
  Droplets,
  Contrast,
  Compass,
  Aperture,
  AppWindow,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Bell,
  Bookmark,
  Box,
  Calendar,
  ChartNoAxesCombined,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Circle,
  CircleCheck,
  CircleDot,
  CircleMinus,
  CirclePlus,
  CircleX,
  Clapperboard,
  Clock,
  Cloud,
  CloudUpload,
  Code,
  Copy,
  Cpu,
  Crop,
  Database,
  Download,
  Eraser,
  ExternalLink,
  Eye,
  EyeOff,
  File,
  FileText,
  Film,
  Filter,
  FlipHorizontal2,
  FlipVertical2,
  Folder,
  Frame,
  Gauge,
  Gem,
  Github,
  Globe,
  HardDrive,
  House,
  Image as ImageIcon,
  Info,
  KeyRound,
  Layers,
  Layers2,
  LayoutGrid,
  Link2,
  List,
  Lock,
  LogOut,
  Mail,
  Maximize2,
  MessageCircle,
  Minimize2,
  Minus,
  Monitor,
  MousePointer2,
  PaintBucket,
  Palette,
  PanelRight,
  Pause,
  PenTool,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Route,
  ScanLine,
  Search,
  Settings,
  Share2,
  Shuffle,
  SlidersHorizontal,
  Spline,
  Tag,
  TextCursorInput,
  Trash2,
  TrendingUp,
  Type,
  Unlock,
  Upload,
  User,
  Waves,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { LucideIcon, LucideProps } from 'lucide-react';

/**
 * One icon system for the whole studio: 24px grid, 1.6px optical stroke,
 * rounded joins. Names stay stable across the app.
 */

/** Bespoke marks: a vector sheet for HTML → EPS, and a frame upscale. */
function VectorFileGlyph({ size = 18, strokeWidth = 1.6 }: LucideProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M14 3H6.8A1.8 1.8 0 0 0 5 4.8v14.4A1.8 1.8 0 0 0 6.8 21h10.4a1.8 1.8 0 0 0 1.8-1.8V8z" />
      <path d="M14 3v5h5" />
      <path d="M8.2 16.6c1.2-4.3 5.9-5.9 8.1-2.7" />
      <circle cx="8.2" cy="16.6" r="1.15" />
      <circle cx="16.3" cy="13.9" r="1.15" />
      <path d="M7.2 13.4h2v2h-2z" opacity=".25" />
    </svg>
  );
}

function ModelGlyph({ size = 18, strokeWidth = 1.6 }: LucideProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3" y="3" width="10" height="10" rx="2" />
      <rect x="11" y="11" width="10" height="10" rx="2" />
      <path d="M15 7h5v5" opacity=".55" />
      <path d="M9 13v4h4" opacity=".55" />
    </svg>
  );
}

const CUSTOM_ICONS = {
  'vector-file': VectorFileGlyph,
  model: ModelGlyph,
} as unknown as Record<string, LucideIcon>;

const ICONS = {
  home: House,
  image: ImageIcon,
  film: Film,
  film_frame: Clapperboard,
  layers: Layers,
  'layers-2': Layers2,
  code: Code,
  frame: Frame,
  type: Type,
  pen: PenTool,
  cube: Box,
  palette: Palette,
  download: Download,
  upload: Upload,
  settings: Settings,
  user: User,
  lock: Lock,
  unlock: Unlock,
  key: KeyRound,
  globe: Globe,
  cpu: Cpu,
  database: Database,
  'hard-drive': HardDrive,
  folder: Folder,
  check: Check,
  x: X,
  play: Play,
  pause: Pause,
  plus: Plus,
  minus: Minus,
  trash: Trash2,
  refresh: RefreshCw,
  search: Search,
  external: ExternalLink,
  info: Info,
  clock: Clock,
  calendar: Calendar,
  sliders: SlidersHorizontal,
  expand: Maximize2,
  shrink: Minimize2,
  crop: Crop,
  shuffle: Shuffle,
  file: File,
  'file-text': FileText,
  grid: LayoutGrid,
  list: List,
  eye: Eye,
  'eye-off': EyeOff,
  logout: LogOut,
  mail: Mail,
  copy: Copy,
  cloud: Cloud,
  'cloud-up': CloudUpload,
  scan: ScanLine,
  mask: Eraser,
  motion: Waves,
  background: PaintBucket,
  tag: Tag,
  vector: Spline,
  maximize: Maximize2,
  waves: Waves,
  'vector-file': CUSTOM_ICONS['vector-file'],
  model: CUSTOM_ICONS.model,
  trace: Route,
  diamond: Gem,
  gauge: Gauge,
  activity: Activity,
  link: Link2,
  rotate: RotateCw,
  filter: Filter,
  bookmark: Bookmark,
  bell: Bell,
  monitor: Monitor,
  dot: Circle,
  'minus_circle': CircleMinus,
  'plus_circle': CirclePlus,
  'check_circle': CircleCheck,
  'circle-x': CircleX,
  'circle-dot': CircleDot,
  compass: Compass,
  sunrise: Sun,
  sun: Sun,
  flame: Flame,
  droplets: Droplets,
  flower: Flower2,
  mountain: Mountain,
  radio: Radio,
  grain: ScanLine,
  aperture: Aperture,
  contrast: Contrast,
  'arrow-down': ArrowDown,
  'arrow-left': ArrowLeft,
  'arrow-right': ArrowRight,
  'arrow-up': ArrowUp,
  'arrow-up-right': ArrowUpRight,
  'chevron-down': ChevronDown,
  'chevron-left': ChevronLeft,
  'chevron-right': ChevronRight,
  'chevron-up': ChevronUp,
  'align-left': AlignLeft,
  'text-cursor': TextCursorInput,
  'flip-h': FlipHorizontal2,
  'flip-v': FlipVertical2,
  'panel-right': PanelRight,
  'window-restore': AppWindow,
  windows: AppWindow,
  select: MousePointer2,
  name: Type,
  message: MessageCircle,
  github: Github,
  share: Share2,
  'trend-up': TrendingUp,
  stock: ChartNoAxesCombined,
  'zoom-in': ZoomIn,
  'zoom-out': ZoomOut,
} as const satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

export interface IconProps extends Omit<LucideProps, 'ref'> {
  name: IconName;
  size?: number;
}

export function Icon({ name, size = 18, strokeWidth = 1.6, ...rest }: IconProps) {
  const Glyph = ICONS[name] ?? Circle;
  return (
    <Glyph
      size={size}
      strokeWidth={strokeWidth}
      absoluteStrokeWidth
      aria-hidden="true"
      focusable="false"
      {...rest}
    />
  );
}
