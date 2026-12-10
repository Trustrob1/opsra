/**
 * frontend/src/modules/hospitality/BtnIcon.jsx
 * One small icon for the start of a button label. The words always stay next to it; the icon is decoration (hidden from screen readers).
 * Use <Ic n="pay" /> inside a button. The button styles already line the icon and the text up.
 */
import {
  LogIn, LogOut, Banknote, Plus, MessageSquare, CalendarDays, ArrowRightLeft, XCircle, UserX, Ban, Receipt, Undo2, Check, Copy, ArrowRight,
  ArrowLeft, Unlock, ListChecks, Tag, Clock, Bell, Send, Users, SkipForward, Save, RotateCcw, ExternalLink, ShieldCheck, Eye, EyeOff, X, Printer, Mail,
} from 'lucide-react'

const MAP = {
  checkin: LogIn, checkout: LogOut, pay: Banknote, add: Plus, message: MessageSquare, dates: CalendarDays, move: ArrowRightLeft, cancel: XCircle, noshow: UserX,
  void: Ban, receipt: Receipt, refund: Undo2, ok: Check, copy: Copy, open: ArrowRight, back: ArrowLeft, release: Unlock, selectall: ListChecks, discount: Tag,
  hold: Clock, remind: Bell, send: Send, group: Users, skip: SkipForward, save: Save, again: RotateCcw, link: ExternalLink, approve: ShieldCheck, show: Eye, hide: EyeOff, close: X, print: Printer, mail: Mail,
}

export default function Ic({ n, size = 16 }) {
  const I = MAP[n]
  return I ? <I size={size} strokeWidth={2.2} aria-hidden="true" style={{ flex: 'none' }} /> : null
}
