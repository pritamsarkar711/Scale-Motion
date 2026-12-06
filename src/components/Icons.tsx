import {
  Activity,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndVertical,
  AlignLeft,
  AlignRight,
  AlignStartVertical,
  BookOpen,
  Coffee,
  GalleryHorizontalEnd,
  Laptop,
  ShoppingBag,
  Sun,
  Radio,
  Mountain,
  Flower2,
  Rose,
  Flame,
  Droplets,
  Contrast,
  Compass,
  Aperture,
  AppWindow,
  ArrowDown,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  ArrowUpToLine,
  Bell,
  Bookmark,
  Box,
  BringToFront,
  Boxes,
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
  CircleHelp,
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
  FileCode2,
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
  Leaf,
  Link2,
  List,
  Lock,
  LogOut,
  Mail,
  Maximize2,
  Hand,
  MessageCircle,
  Minimize2,
  Minus,
  Monitor,
  MoveHorizontal,
  MoveVertical,
  MousePointer2,
  PaintBucket,
  Palette,
  PanelRight,
  Pause,
  PawPrint,
  PenTool,
  Play,
  Plus,
  RectangleHorizontal,
  RectangleVertical,
  RefreshCw,
  RotateCw,
  ScanLine,
  Search,
  SendToBack,
  Settings,
  Share2,
  Shuffle,
  Smartphone,
  Square,
  SlidersHorizontal,
  Tablet,
  Tag,
  TextCursorInput,
  Trash2,
  TrendingUp,
  Type,
  Ungroup,
  Unlock,
  Upload,
  Wallpaper,
  User,
  Waves,
  Waypoints,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ReactNode } from 'react';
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

/** AI generation: a wand with a spark, drawn to match the 1.6 px icon grid. */
function AiGlyph({ size = 18, strokeWidth = 1.6 }: LucideProps) {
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
      <path d="m4.5 19.5 9.8-9.8" />
      <path d="M12.8 7.2 16.8 11.2" />
      <path d="M17.5 3.2v3.6M15.7 5h3.6" />
      <path d="M20.2 10.6v2.8M18.8 12h2.8" />
      <path d="M8.2 3.8v2.4M7 5h2.4" />
    </svg>
  );
}

/** Vector pen nib: the clearest mark for editable, resolution free artwork. */
function VectorGlyph({ size = 18, strokeWidth = 1.6 }: LucideProps) {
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
      <path d="M12 2.7 19.1 9.8 12 21.3 4.9 9.8z" />
      <path d="M12 12.1v9.2" />
      <circle cx="12" cy="9.8" r="1.9" />
    </svg>
  );
}


/**
 * The three export formats share one sheet silhouette so the switch reads as a
 * set, and differ only by what the format actually is: an editable path with
 * handles (SVG), crop marks on a press sheet (EPS) or an Illustrator nib (AI).
 */
const SHEET = 'M14 3H6.8A1.8 1.8 0 0 0 5 4.8v14.4A1.8 1.8 0 0 0 6.8 21h10.4a1.8 1.8 0 0 0 1.8-1.8V8z';

function FileFormatFrame({ size = 18, strokeWidth = 1.6, children }: LucideProps & { children: ReactNode }) {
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
      <path d={SHEET} />
      <path d="M14 3v5h5" />
      {children}
    </svg>
  );
}

function SvgFileGlyph(props: LucideProps) {
  return (
    <FileFormatFrame {...props}>
      <path d="M7.7 19.1C9.7 12.9 14.3 12.9 16.3 19.1" />
      <path d="M6.7 18.2h2v2h-2z" />
      <path d="M15.3 18.2h2v2h-2z" />
      <circle cx="12" cy="13.4" r="0.95" />
    </FileFormatFrame>
  );
}

function EpsFileGlyph(props: LucideProps) {
  return (
    <FileFormatFrame {...props}>
      <path d="M8.9 12.6h6.2v6.6H8.9z" opacity=".45" />
      <path d="M7.5 12.6h1.4M8.9 11.2v1.4M16.5 12.6h-1.4M15.1 11.2v1.4M7.5 19.2h1.4M8.9 20.6v-1.4M16.5 19.2h-1.4M15.1 20.6v-1.4" />
    </FileFormatFrame>
  );
}

function AiFileGlyph(props: LucideProps) {
  return (
    <FileFormatFrame {...props}>
      <path d="M9.4 19.6 12 12.2l2.6 7.4" />
      <path d="M10.4 17h3.2" />
    </FileFormatFrame>
  );
}

const CUSTOM_ICONS = {
  'vector-file': VectorFileGlyph,
  vector: VectorGlyph,
  'wand-sparkles': AiGlyph,
  'file-svg': SvgFileGlyph,
  'file-eps': EpsFileGlyph,
  'file-ai': AiFileGlyph,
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
  hand: Hand,
  shrink: Minimize2,
  crop: Crop,
  square: Square,
  portrait: RectangleVertical,
  landscape: RectangleHorizontal,
  story: Smartphone,
  width: MoveHorizontal,
  height: MoveVertical,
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
  eraser: Eraser,
  motion: Waves,
  background: PaintBucket,
  tag: Tag,
  vector: CUSTOM_ICONS.vector,
  'wand-sparkles': CUSTOM_ICONS['wand-sparkles'],
  maximize: Maximize2,
  waves: Waves,
  'vector-file': CUSTOM_ICONS['vector-file'],
  'file-svg': CUSTOM_ICONS['file-svg'],
  'file-eps': CUSTOM_ICONS['file-eps'],
  'file-ai': CUSTOM_ICONS['file-ai'],
  rose: Rose,
  'html-vector': FileCode2,
  'video-upscale': Clapperboard,
  model: Boxes,
  trace: Waypoints,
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
  'circle-help': CircleHelp,
  compass: Compass,
  sunrise: Sun,
  sun: Sun,
  flame: Flame,
  droplets: Droplets,
  flower: Flower2,
  leaf: Leaf,
  paw: PawPrint,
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
  'bring-forward': BringToFront,
  'send-backward': SendToBack,
  'bring-front': ArrowUpToLine,
  'send-back': ArrowDownToLine,
  'chevron-down': ChevronDown,
  'chevron-left': ChevronLeft,
  'chevron-right': ChevronRight,
  'chevron-up': ChevronUp,
  'align-left': AlignLeft,
  'align-right': AlignRight,
  'align-center': AlignCenterHorizontal,
  'align-middle': AlignCenterVertical,
  'align-top': AlignStartVertical,
  'align-bottom': AlignEndVertical,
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
  smartphone: Smartphone,
  tablet: Tablet,
  laptop: Laptop,
  mug: Coffee,
  tote: ShoppingBag,
  card: BookOpen,
  poster: Wallpaper,
  ledge: GalleryHorizontalEnd,
  ungroup: Ungroup,
} as const satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

/**
 * Shape glyphs for frame ratios, so a picker shows the box it names instead of
 * nine identical crop marks. Keys are the ratio ids used by the motion engine,
 * the background page and the vector generator.
 */
const RATIO_ICONS = {
  '21:9': 'film',
  '16:9': 'landscape',
  '3:2': 'image',
  '4:3': 'monitor',
  '1:1': 'square',
  '4:5': 'portrait',
  '3:4': 'frame',
  '2:3': 'bookmark',
  '9:16': 'story',
} as const satisfies Record<string, IconName>;

export function ratioIcon(id: string): IconName {
  return RATIO_ICONS[id as keyof typeof RATIO_ICONS] ?? 'crop';
}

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
