import Camera from 'pixelarticons/svg/camera.svg'
import Crop from 'pixelarticons/svg/crop.svg'
import Cut from 'pixelarticons/svg/cut.svg'
import More from 'pixelarticons/svg/more-horizontal.svg'
import Left from 'pixelarticons/svg/align-start-vertical.svg'
import Center from 'pixelarticons/svg/align-center-vertical.svg'
import Right from 'pixelarticons/svg/align-end-vertical.svg'
import Top from 'pixelarticons/svg/align-start-horizontal.svg'
import Middle from 'pixelarticons/svg/align-center-horizontal.svg'
import Bottom from 'pixelarticons/svg/align-end-horizontal.svg'
import Across from 'pixelarticons/svg/align-horizontal-space-between.svg'
import Down from 'pixelarticons/svg/align-vertical-space-between.svg'
import Lock from 'pixelarticons/svg/lock.svg'
import Unlock from 'pixelarticons/svg/unlock.svg'
import Circle from 'pixelarticons/svg/circle.svg'
import ChevronDown from 'pixelarticons/svg/chevron-down.svg'
import CloudCheck from 'pixelarticons/svg/check-double.svg'
import RefreshCw from 'pixelarticons/svg/refresh.svg'
import QrCode from 'pixelarticons/svg/qr-code.svg'
import LayoutDashboard from 'pixelarticons/svg/layout.svg'
import List from 'pixelarticons/svg/bulletlist.svg'
import Upload from 'pixelarticons/svg/upload.svg'
import MousePointer2 from 'pixelarticons/svg/cursor-minimal.svg'
import Hand from 'pixelarticons/svg/hand.svg'
import Paperclip from 'pixelarticons/svg/file.svg'
import Trash2 from 'pixelarticons/svg/trash.svg'
import Minus from 'pixelarticons/svg/minus.svg'
import Plus from 'pixelarticons/svg/plus.svg'
import Scan from 'pixelarticons/svg/frame.svg'
import X from 'pixelarticons/svg/close.svg'
import FileText from 'pixelarticons/svg/file-text.svg'
import Copy from 'pixelarticons/svg/copy.svg'
import Download from 'pixelarticons/svg/download.svg'
import Image from 'pixelarticons/svg/image.svg'
import Move from 'pixelarticons/svg/move.svg'
import Expand from 'pixelarticons/svg/expand.svg'
import Clock3 from 'pixelarticons/svg/clock.svg'
import ArrowRight from 'pixelarticons/svg/arrow-right.svg'
import Loader from 'pixelarticons/svg/loader.svg'
import TriangleAlert from 'pixelarticons/svg/warning-diamond.svg'
import ClipboardPaste from 'pixelarticons/svg/clipboard.svg'
import Folder from 'pixelarticons/svg/folder.svg'
import CloudOff from 'pixelarticons/svg/warning-diamond.svg'
import Undo from 'pixelarticons/svg/undo.svg'
import Redo from 'pixelarticons/svg/redo.svg'
import Rect from 'pixelarticons/svg/square.svg'
import Keyboard from 'pixelarticons/svg/keyboard.svg'
import Edit from 'pixelarticons/svg/pen-square.svg'
import Erase from 'pixelarticons/svg/eraser.svg'

import Mirror from 'pixelarticons/svg/flip-horizontal-2.svg'
import Check from 'pixelarticons/svg/check.svg'

const glyph = (d: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor"><path fill-rule="evenodd" d="${d}"/></svg>`
const Type = glyph('M4 4h16v5h-2V6h-5v12h3v2H8v-2h3V6H6v3H4z')
const Arrow = glyph('M10 4h10v10h-2V8h-2v2h-2v2h-2v2h-2v2H8v2H6v2H4v-2h2v-2h2v-2h2v-2h2v-2h2V8h2V6h-6z')
const Pencil = glyph('M14 2h5v2h2v2h1v4h-3v3h-2v4h-3v1h-4v1H6v2H2v-4h2v-4h1V9h1V6h5V5h3z M8 8v3H7v4H6v2h2v-2h2v-2h1v-2h3v3h-2v1h-2v2h3v-1h2v-4h2v-2h-2V8h-2V7h-3v1z M16 4v2h2v2h2V6h-1V4z')

const Rotate = glyph('M9 3h7v2h3V2h2v8h-8V8h5V7h-2V5H9v2H7v2H5v6h2v2h2v2h6v-2h2v-2h2v-3h2v3h-2v4h-4v2H9v-2H5v-4H3V9h2V5h4z')
const Group = glyph('M2 2h6v2h8V2h6v6h-2v8h2v6h-6v-2H8v2H2v-6h2V8H2z M8 6v2H6v8h2v2h8v-2h2V8h-2V6z M8 9h5v6H8z M14 9h2v6h-2z')
const Ungroup = glyph('M2 2h12v6h-2V4H4v8h4v2H2z M10 10h12v12H10z M12 12v8h8v-8z')
const Line = glyph('M3 19h2v-2h2v-2h2v-2h2v-2h2V9h2V7h2V5h2V3h2v4h-2v2h-2v2h-2v2h-2v2h-2v2H9v2H7v2H3z')
const icons = { Lock, Unlock, Circle, Line, Group, Ungroup, Camera, Crop, Cut, More, Left, Center, Right, Top, Middle, Bottom, Across, Down, Rotate, Mirror, Check, ChevronDown, CloudCheck, RefreshCw, QrCode, LayoutDashboard, List, Upload, Type, MousePointer2, Hand, Pencil, Paperclip, Trash2, Minus, Plus, Scan, X, FileText, Copy, Download, Image, Move, Expand, Clock3, ArrowRight, Loader, TriangleAlert, ClipboardPaste, Folder, CloudOff, Undo, Redo, Rect, Arrow, Keyboard, Edit, Erase }
export type Icon = keyof typeof icons
const cache = new Map<Icon, SVGSVGElement>()
export function icon(name: Icon) {
  let svg = cache.get(name)
  if (!svg) {
    svg = new DOMParser().parseFromString(icons[name], 'image/svg+xml').documentElement as unknown as SVGSVGElement
    svg.setAttribute('aria-hidden', 'true')
    svg.setAttribute('class', 'pixel ' + name)
    cache.set(name, svg)
  }
  return svg.cloneNode(true) as SVGSVGElement
}
