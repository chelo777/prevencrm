import { describe, expect, it } from "vitest";
import { computePriority, isHighPotentialCategory, type PriorityInput } from "./priority";

const empty: PriorityInput = {
  hasValidEmail: false, hasAnyEmail: false, website: null, reviews: 0,
  isClaimed: false, phoneValid: false, employeesEst: null, category: null,
};

describe("computePriority", () => {
  it("vacía = 0", () => expect(computePriority(empty)).toBe(0));
  it("correo verificado pesa más que uno sin verificar", () => {
    expect(computePriority({ ...empty, hasValidEmail: true, hasAnyEmail: true })).toBe(30);
    expect(computePriority({ ...empty, hasAnyEmail: true })).toBe(10);
  });
  it("reseñas topean en 20", () => {
    expect(computePriority({ ...empty, reviews: 19 })).toBe(3);
    expect(computePriority({ ...empty, reviews: 5000 })).toBe(20);
  });
  it("empleados: 10–49 suma 10, 50+ suma 20, menos no suma", () => {
    expect(computePriority({ ...empty, employeesEst: 5 })).toBe(0);
    expect(computePriority({ ...empty, employeesEst: 31 })).toBe(10);
    expect(computePriority({ ...empty, employeesEst: 126 })).toBe(20);
  });
  it("todo junto topea en 100", () => {
    expect(computePriority({
      hasValidEmail: true, hasAnyEmail: true, website: "x", reviews: 500, isClaimed: true,
      phoneValid: true, employeesEst: 300, category: "Estudio contable",
    })).toBe(100);
  });
});

describe("isHighPotentialCategory", () => {
  it("reconoce rubros", () => {
    expect(isHighPotentialCategory("Empresa de contabilidad")).toBe(true);
    expect(isHighPotentialCategory("Constructora")).toBe(true);
    expect(isHighPotentialCategory("Heladería")).toBe(false);
    expect(isHighPotentialCategory(null)).toBe(false);
  });
});
