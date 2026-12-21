import {
  FileText,
  Globe,
  KeyRound,
  LayoutGrid,
  Palette,
  PlugZap,
  Shield,
  Tags,
  User,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';

/**
 * Settings information architecture for the redesigned page.
 *
 * The flat tab strip became a grouped left rail with a new Overview
 * landing. The URL query param stays `?tab=` (deep-linkable, and it
 * keeps the existing links in sidebar.tsx / header.tsx working) — we
 * just map the old values onto the new sections.
 */
export const SETTINGS_SECTIONS = [
  'overview',
  'profile',
  'security',
  'appearance',
  'whatsapp',
  'templates',
  'fields',
  'members',
  'landing',
  'api',
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export const DEFAULT_SECTION: SettingsSection = 'overview';

/** Rail grouping. `adminOnly` items se ocultan a los no-admin (agent/viewer). */
export interface SectionMeta {
  id: SettingsSection;
  label: string;
  icon: LucideIcon;
  group: 'top' | 'account' | 'workspace';
  /** Solo admin+. El rail lo esconde y la página lo redirige al Resumen. */
  adminOnly?: boolean;
}

export const SECTION_META: Record<SettingsSection, SectionMeta> = {
  overview: { id: 'overview', label: 'Resumen', icon: LayoutGrid, group: 'top' },
  profile: { id: 'profile', label: 'Tu perfil', icon: User, group: 'account' },
  security: { id: 'security', label: 'Acceso y seguridad', icon: Shield, group: 'account' },
  appearance: { id: 'appearance', label: 'Apariencia', icon: Palette, group: 'account' },
  whatsapp: { id: 'whatsapp', label: 'WhatsApp', icon: PlugZap, group: 'workspace' },
  templates: { id: 'templates', label: 'Plantillas', icon: FileText, group: 'workspace' },
  fields: { id: 'fields', label: 'Campos y etiquetas', icon: Tags, group: 'workspace' },
  // Miembros: solo admin — un agente no debe ver quiénes compran datos.
  members: { id: 'members', label: 'Miembros del equipo', icon: UsersRound, group: 'workspace', adminOnly: true },
  // Medición de la landing: IDs de píxel/Analytics. Solo admin.
  landing: { id: 'landing', label: 'Sitio web y medición', icon: Globe, group: 'workspace', adminOnly: true },
  api: { id: 'api', label: 'Claves de API', icon: KeyRound, group: 'workspace' },
};

export const RAIL_GROUPS: { label: string | null; group: SectionMeta['group'] }[] = [
  { label: null, group: 'top' },
  { label: 'Cuenta', group: 'account' },
  { label: 'Espacio de trabajo', group: 'workspace' },
];

function isSection(value: string | null): value is SettingsSection {
  return !!value && (SETTINGS_SECTIONS as readonly string[]).includes(value);
}

/**
 * Resolve a raw `?tab=` value to a section. Legacy tabs from the old
 * flat layout collapse onto their new home (Tags + Custom fields → the
 * merged "Fields & tags" section). Anything unknown falls back to the
 * Overview landing.
 */
export function resolveSection(raw: string | null): SettingsSection {
  if (raw === 'tags' || raw === 'custom-fields') return 'fields';
  // La sección "Deals & currency" se retiró (el CRM no maneja montos);
  // los links viejos caen en el Overview.
  if (isSection(raw)) return raw;
  return DEFAULT_SECTION;
}
