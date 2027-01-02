import { ArrowDown, ArrowLeft, ArrowUp, Bell, BellRing, Bot, ChartColumn, Check, ChevronDown, ChevronUp, CircleDot, Copy, Ellipsis, File as FileIcon, Folder, GitPullRequest, Image as ImageIcon, Inbox, Layers, ListChecks, ListOrdered, MessageSquare, MessageSquareText, Pencil, Plus, RefreshCw, SendHorizontal, Settings, Square, SquareTerminal, Star, ClipboardCheck, Radio, Trash2, X, type LucideIcon } from "lucide-react";
import type { ButtonHTMLAttributes } from "react";

// The same names as the desktop app's icon map, so one action looks the same on both.
const icons = {
  Back: ArrowLeft, Settings, Trash: Trash2, Image: ImageIcon, File: FileIcon, Edit: Pencil, Copy, Refresh: RefreshCw, Plus, Close: X, Send: SendHorizontal, Stop: Square,
  Terminal: SquareTerminal, Files: Folder, Plan: ListChecks, Insights: ChartColumn, Issue: CircleDot, Agent: Bot, Comment: MessageSquareText, SideChat: MessageSquare,
  Up: ChevronUp, Down: ChevronDown, Check, Inbox, PR: GitPullRequest, Group: Layers, ArrowUp, ArrowDown, Turns: ListOrdered, More: Ellipsis, Star, Review: ClipboardCheck, External: Radio, Follow: Bell, Following: BellRing,
} satisfies Record<string, LucideIcon>;
export type IconName = keyof typeof icons;

/** A decorative icon as tall as the text around it. Whatever it stands for is named by its button. */
export function Icon({ name }: { name: IconName }) {
  const Glyph = icons[name];
  return <Glyph className="icon" size="1.15em" strokeWidth={1.75} aria-hidden="true" focusable="false" data-icon={name} />;
}

/** A button that shows only an icon. Its name is what a screen reader says and what a long press or a pointer shows. */
export function IconButton({ icon, label, className, ...rest }: { icon: IconName; label: string } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "title" | "children">) {
  return <button type="button" {...rest} className={className ? `icon-only ${className}` : "icon-only"} aria-label={label} title={label}><Icon name={icon} /></button>;
}
