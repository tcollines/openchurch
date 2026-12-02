import type { LucideIcon } from 'lucide-react';
import { Camera, Church, Hand, Heart, HeartHandshake, Megaphone, Mic, Music, Shield, Sparkles, Users, Utensils } from 'lucide-react';
import { Department } from './types';

/** Icons Administration can pick for a church's own departments (stored as the key). */
export const DEPT_ICONS: Record<string, LucideIcon> = {
  music: Music,
  users: Users,
  megaphone: Megaphone,
  camera: Camera,
  heart: Heart,
  mic: Mic,
  shield: Shield,
  hand: Hand,
  care: HeartHandshake,
  food: Utensils,
  sparkles: Sparkles,
  church: Church,
};

/** Tile colours [background, foreground], stored as the background hex. */
export const DEPT_COLORS: [string, string][] = [
  ['#DDEBF7', '#1D4E7A'],
  ['#ECE3F6', '#55307F'],
  ['#FCEFD9', '#7A4300'],
  ['#E3F1D4', '#2F5D10'],
  ['#F9DEDC', '#8F1D14'],
  ['#E4E6F7', '#33397F'],
];

export const customDeptLook = (d: Pick<Department, 'icon' | 'color'> | null | undefined): { icon: LucideIcon; bg: string; fg: string } => {
  const pair = DEPT_COLORS.find(([bg]) => bg === d?.color) ?? DEPT_COLORS[0];
  return { icon: DEPT_ICONS[d?.icon ?? ''] ?? Users, bg: pair[0], fg: pair[1] };
};

/** The usual names of the built-in departments. */
export const CORE_DEPT_LABEL: Record<string, string> = {
  FINANCE: 'Finance',
  BACENTA: 'Bacentas',
  AIRPORT_STARS: 'Ushers & Airport Stars',
  TELE_PASTORING: 'Tele Pastoring',
  CHILDRENS_CHURCH: 'Children’s Church',
  CAMPUSES: 'Campuses',
  DISCIPLESHIP: 'Discipleship',
  ADMIN: 'Administration',
};
/** Names a built-in department is created with — they still show as the usual label. */
const CORE_DEFAULT_NAMES: Record<string, string[]> = {
  FINANCE: ['finance', 'finance department'],
  BACENTA: ['bacentas', 'bacenta', 'bacenta ministry'],
  AIRPORT_STARS: ['airport stars', 'ushers & airport stars', 'airport stars department'],
  TELE_PASTORING: ['tele pastoring', 'telepastoring'],
  CHILDRENS_CHURCH: ["children's church", 'childrens church'],
  CAMPUSES: ['campuses', 'campus', 'campuses ministry', 'campus ministry'],
  DISCIPLESHIP: ['discipleship'],
  ADMIN: ['administration', 'admin'],
};

/**
 * What a department is called in the app. A church's own departments use their name. A built-in one shows
 * its usual label until Administration renames it, then the new name shows everywhere.
 */
export const departmentLabel = (d: Pick<Department, 'code' | 'name'> | null | undefined, fallback = ''): string => {
  if (!d) return fallback;
  const core = CORE_DEPT_LABEL[d.code];
  if (!core) return d.name || fallback;
  const n = (d.name || '').trim().toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ');
  if (!n || n === d.code.toLowerCase() || n === d.code.toLowerCase().replace(/_/g, ' ') || CORE_DEFAULT_NAMES[d.code]?.includes(n)) return core;
  return d.name.trim();
};
