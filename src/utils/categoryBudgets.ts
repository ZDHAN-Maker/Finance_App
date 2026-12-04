const CATEGORY_BUDGETS_KEY = "kas-category-budgets-v1";

export function getCategoryBudgets(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(CATEGORY_BUDGETS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const result: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) {
        result[k] = n;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function setCategoryBudget(categoryId: string, limit: number): Record<string, number> {
  const current = getCategoryBudgets();
  if (!Number.isFinite(limit) || limit <= 0) {
    delete current[categoryId];
  } else {
    current[categoryId] = Math.round(limit);
  }
  if (typeof window !== "undefined") {
    localStorage.setItem(CATEGORY_BUDGETS_KEY, JSON.stringify(current));
  }
  return current;
}

export function evaluateCategoryBudgetStatus(
  categoryId: string | null | undefined,
  spentThisMonth: number
): { level: "warning" | "over-budget" | null; limit: number; excess: number } {
  if (!categoryId) return { level: null, limit: 0, excess: 0 };
  const budgets = getCategoryBudgets();
  const limit = budgets[categoryId] ?? 0;
  if (limit <= 0) return { level: null, limit: 0, excess: 0 };

  if (spentThisMonth > limit) {
    return { level: "over-budget", limit, excess: spentThisMonth - limit };
  }
  if (spentThisMonth >= limit * 0.8) {
    return { level: "warning", limit, excess: 0 };
  }
  return { level: null, limit, excess: 0 };
}
