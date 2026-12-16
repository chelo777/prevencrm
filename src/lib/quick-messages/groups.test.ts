import { describe, expect, it } from "vitest";
import {
  groupQuickMessages,
  hasCategories,
  listCategories,
  moveGroup,
  moveItemInGroup,
  normalizeCategory,
} from "./groups";
import type { QuickMessage } from "./render";

function msg(id: string, category?: string | null): QuickMessage {
  return { id, name: id, body: `texto ${id}`, position: 0, category };
}

const ids = (items: QuickMessage[] | null) => items?.map((i) => i.id) ?? null;

describe("normalizeCategory", () => {
  it("limpia espacios y devuelve null si queda vacío", () => {
    expect(normalizeCategory("  Primer   contacto ")).toBe("Primer contacto");
    expect(normalizeCategory("   ")).toBeNull();
    expect(normalizeCategory(null)).toBeNull();
    expect(normalizeCategory(undefined)).toBeNull();
  });

  it("corta al largo máximo", () => {
    expect(normalizeCategory("x".repeat(60))).toHaveLength(40);
  });
});

describe("groupQuickMessages", () => {
  it("agrupa respetando el orden de llegada de grupos y mensajes", () => {
    const groups = groupQuickMessages([
      msg("a", "Primer contacto"),
      msg("b", "Seguimiento"),
      msg("c", "Primer contacto"),
      msg("d"),
      msg("e", "Seguimiento"),
    ]);
    expect(groups.map((g) => g.label)).toEqual([
      "Primer contacto",
      "Seguimiento",
      "Sin categoría",
    ]);
    expect(groups.map((g) => ids(g.items))).toEqual([
      ["a", "c"],
      ["b", "e"],
      ["d"],
    ]);
  });

  it("junta categorías que solo difieren en mayúsculas o espacios", () => {
    const groups = groupQuickMessages([
      msg("a", "Seguimiento"),
      msg("b", " seguimiento "),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].label).toBe("Seguimiento");
  });

  it("sin categorías devuelve un solo grupo y la lista va plana", () => {
    const groups = groupQuickMessages([msg("a"), msg("b", null), msg("c", "")]);
    expect(groups).toHaveLength(1);
    expect(groups[0].category).toBeNull();
    expect(hasCategories(groups)).toBe(false);
  });

  it("lista vacía → sin grupos", () => {
    expect(groupQuickMessages([])).toEqual([]);
  });
});

describe("listCategories", () => {
  it("devuelve las categorías en uso, sin la vacía", () => {
    expect(
      listCategories([msg("a", "Cotización"), msg("b"), msg("c", "Caídos")]),
    ).toEqual(["Cotización", "Caídos"]);
  });
});

describe("moveItemInGroup", () => {
  const items = [
    msg("a", "Uno"),
    msg("b", "Dos"),
    msg("c", "Uno"),
    msg("d", "Dos"),
  ];

  it("mueve dentro del grupo y devuelve la lista agrupada", () => {
    expect(ids(moveItemInGroup(items, "c", -1))).toEqual(["c", "a", "b", "d"]);
    expect(ids(moveItemInGroup(items, "b", 1))).toEqual(["a", "c", "d", "b"]);
  });

  it("no cruza el borde del grupo", () => {
    expect(moveItemInGroup(items, "a", -1)).toBeNull();
    expect(moveItemInGroup(items, "c", 1)).toBeNull();
    expect(moveItemInGroup(items, "no-existe", 1)).toBeNull();
  });

  it("no modifica la lista original", () => {
    const before = ids(items);
    moveItemInGroup(items, "c", -1);
    expect(ids(items)).toEqual(before);
  });
});

describe("moveGroup", () => {
  const items = [msg("a", "Uno"), msg("b", "Dos"), msg("c", "Uno"), msg("d")];

  it("mueve el grupo entero", () => {
    expect(ids(moveGroup(items, "Dos", -1))).toEqual(["b", "a", "c", "d"]);
    expect(ids(moveGroup(items, null, -1))).toEqual(["a", "c", "d", "b"]);
  });

  it("no pasa del primero ni del último", () => {
    expect(moveGroup(items, "Uno", -1)).toBeNull();
    expect(moveGroup(items, null, 1)).toBeNull();
    expect(moveGroup(items, "No existe", 1)).toBeNull();
  });
});
