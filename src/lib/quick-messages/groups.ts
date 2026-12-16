// Mensajes rápidos: agrupación por categoría (migración 056). Pura y sin
// dependencias — testeada en groups.test.ts. La usan la hoja de envío
// (elegir rápido) y el constructor (ordenar y editar).
//
// El orden lo sigue mandando `position`: los grupos aparecen según su primer
// mensaje y, dentro de cada grupo, los mensajes en el orden en que vienen.

import type { QuickMessage } from "./render";

export const UNCATEGORIZED_LABEL = "Sin categoría";
export const CATEGORY_MAX_LENGTH = 40;

export interface QuickMessageGroup {
  /** null = mensajes sin categoría. */
  category: string | null;
  /** Texto a mostrar (la categoría, o "Sin categoría"). */
  label: string;
  items: QuickMessage[];
}

/** Limpia lo que escribe el usuario: espacios, largo máximo, vacío → null. */
export function normalizeCategory(
  raw: string | null | undefined,
): string | null {
  const value = (raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, CATEGORY_MAX_LENGTH)
    .trim();
  return value || null;
}

// "Seguimiento" y "seguimiento" son el mismo grupo. La clave vacía es la de
// "sin categoría": no puede chocar porque una categoría nunca queda vacía.
function keyOf(category: string | null): string {
  return category === null ? "" : category.toLocaleLowerCase("es");
}

/**
 * Agrupa una lista YA ordenada por posición. Conserva el orden de llegada:
 * de los grupos (por su primer mensaje) y de los mensajes dentro de cada uno.
 */
export function groupQuickMessages(
  items: readonly QuickMessage[],
): QuickMessageGroup[] {
  const groups = new Map<string, QuickMessageGroup>();
  for (const item of items) {
    const category = normalizeCategory(item.category);
    const key = keyOf(category);
    let group = groups.get(key);
    if (!group) {
      group = { category, label: category ?? UNCATEGORIZED_LABEL, items: [] };
      groups.set(key, group);
    }
    group.items.push(item);
  }
  return [...groups.values()];
}

/** true si al menos un mensaje tiene categoría (si no, la lista va plana). */
export function hasCategories(groups: readonly QuickMessageGroup[]): boolean {
  return groups.some((g) => g.category !== null);
}

/** Categorías en uso, en el orden en que aparecen. */
export function listCategories(items: readonly QuickMessage[]): string[] {
  return groupQuickMessages(items).flatMap((g) =>
    g.category === null ? [] : [g.category],
  );
}

function flatten(groups: readonly QuickMessageGroup[]): QuickMessage[] {
  return groups.flatMap((g) => g.items);
}

/**
 * Sube o baja un mensaje DENTRO de su grupo. Devuelve la lista completa en
 * el orden nuevo (agrupada), o null si no hay movimiento posible.
 */
export function moveItemInGroup(
  items: readonly QuickMessage[],
  id: string,
  delta: -1 | 1,
): QuickMessage[] | null {
  const groups = groupQuickMessages(items);
  for (const group of groups) {
    const index = group.items.findIndex((item) => item.id === id);
    if (index === -1) continue;
    const target = index + delta;
    if (target < 0 || target >= group.items.length) return null;
    [group.items[index], group.items[target]] = [
      group.items[target],
      group.items[index],
    ];
    return flatten(groups);
  }
  return null;
}

/**
 * Sube o baja un grupo entero. Devuelve la lista completa en el orden nuevo,
 * o null si no hay movimiento posible.
 */
export function moveGroup(
  items: readonly QuickMessage[],
  category: string | null,
  delta: -1 | 1,
): QuickMessage[] | null {
  const groups = groupQuickMessages(items);
  const key = keyOf(normalizeCategory(category));
  const index = groups.findIndex((g) => keyOf(g.category) === key);
  if (index === -1) return null;
  const target = index + delta;
  if (target < 0 || target >= groups.length) return null;
  [groups[index], groups[target]] = [groups[target], groups[index]];
  return flatten(groups);
}
