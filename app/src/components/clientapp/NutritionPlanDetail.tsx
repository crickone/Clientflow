"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { Check, ChevronDown, ChevronUp, Plus, RotateCcw, ShoppingBasket } from "lucide-react";
import { toast } from "sonner";

import { Card, DocumentCard, PageTitle, SectionTitle } from "@/components/clientapp/ui";
import { DayTabs } from "@/components/clientapp/DayTabs";
import { logPlannedMealAction } from "@/app/app/actions";
import {
  buildGroceryList,
  formatGroceryAmount,
  plannedMealToLogPayload,
  type GroceryItem,
} from "@/lib/nutritionGroceryModel";
import {
  dayTotals,
  mealTotals,
  roundMacros,
  PLAN_TYPE_LABEL,
  type DayInput,
  type MacroMode,
  type Macros,
  type MealInput,
  type PlanInput,
  type PlanType,
} from "@/lib/nutritionModel";

/**
 * The full render of an assigned nutrition plan for the client app —
 * days → meals → foods (type "full"), macro targets (type "macro"), or an
 * attached document (type "upload"). Includes 1-tap meal logging into today's
 * food diary and an auto-aggregated weekly grocery shopping list.
 */
export function NutritionPlanDetail({ plan }: { plan: PlanInput }) {
  const [dayIdx, setDayIdx] = useState(0);
  const [showGrocery, setShowGrocery] = useState(false);
  const day: DayInput | undefined = plan.days[dayIdx];

  const groceryItems = useMemo(
    () => (plan.type === "full" ? buildGroceryList(plan.days) : []),
    [plan.type, plan.days],
  );

  const typeLabel =
    plan.type === "macro"
      ? `${PLAN_TYPE_LABEL.macro} · ${plan.macroMode === "daily" ? "Daily totals" : "Per meal"}`
      : PLAN_TYPE_LABEL[plan.type];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <PageTitle sub={typeLabel}>{plan.title}</PageTitle>

      {plan.type === "upload" ? (
        <DocumentCard href={`/api/app/nutrition/file?plan=${plan.id}`} name={plan.uploadOriginalName ?? plan.title} />
      ) : plan.days.length === 0 ? (
        <Card>
          <div style={emptyStyle}>This plan has no days yet — check back once your coach fills it in.</div>
        </Card>
      ) : (
        <>
          {groceryItems.length > 0 && (
            <GroceryListPanel
              storageKey={`grocery-v1:${plan.id ?? plan.title}`}
              items={groceryItems}
              dayCount={plan.days.length}
              open={showGrocery}
              onToggle={() => setShowGrocery((v) => !v)}
            />
          )}

          <DayTabs labels={plan.days.map((d, i) => d.name || `Day ${i + 1}`)} active={dayIdx} onChange={setDayIdx} />

          {day && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {plan.type === "macro" && plan.macroMode === "daily" && (
                <MacroStatCard macros={roundMacros(dayTotals(day, plan.type, plan.macroMode))} />
              )}

              {day.notes && (
                <Card>
                  <div style={{ fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.5, whiteSpace: "pre-wrap" }}>{day.notes}</div>
                </Card>
              )}

              {day.meals.length === 0
                ? !(plan.type === "macro" && plan.macroMode === "daily") && (
                    <Card>
                      <div style={emptyStyle}>No meals added for this day yet.</div>
                    </Card>
                  )
                : day.meals.map((meal, mi) => (
                    <MealCard
                      key={`${dayIdx}-${mi}`}
                      meal={meal}
                      type={plan.type}
                      macroMode={plan.macroMode}
                      planTitle={plan.title}
                    />
                  ))}
            </div>
          )}
        </>
      )}

      {plan.notes && (
        <div>
          <SectionTitle>Notes from your coach</SectionTitle>
          <Card>
            <div style={{ fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.6, whiteSpace: "pre-wrap" }}>{plan.notes}</div>
          </Card>
        </div>
      )}
    </div>
  );
}

function GroceryListPanel({
  storageKey,
  items,
  dayCount,
  open,
  onToggle,
}: {
  storageKey: string;
  items: GroceryItem[];
  dayCount: number;
  open: boolean;
  onToggle: () => void;
}) {
  const [checked, setChecked] = useState<Record<string, boolean>>({});

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") setChecked(parsed as Record<string, boolean>);
      }
    } catch {
      // Ignore storage errors (private browsing / quota).
    }
  }, [storageKey]);

  const persist = (next: Record<string, boolean>) => {
    setChecked(next);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Ignore storage errors.
    }
  };

  const toggleItem = (key: string) => {
    const next = { ...checked, [key]: !checked[key] };
    if (!next[key]) delete next[key];
    persist(next);
  };

  const tickedCount = items.filter((i) => checked[i.key]).length;

  return (
    <Card style={{ display: "flex", flexDirection: "column", gap: open ? 12 : 0 }}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          width: "100%",
          background: "transparent",
          border: "none",
          padding: 0,
          cursor: "pointer",
          textAlign: "left",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          <span
            style={{
              width: 32,
              height: 32,
              borderRadius: "var(--radius)",
              background: "var(--surface-2)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--text-primary)",
              flexShrink: 0,
            }}
          >
            <ShoppingBasket size={16} aria-hidden />
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>Shopping list</div>
            <div style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
              {tickedCount > 0
                ? `${tickedCount} of ${items.length} picked up`
                : `${items.length} ingredients across ${dayCount} ${dayCount === 1 ? "day" : "days"}`}
            </div>
          </div>
        </div>
        {open ? (
          <ChevronUp size={16} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} aria-hidden />
        ) : (
          <ChevronDown size={16} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} aria-hidden />
        )}
      </button>

      {open && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, borderTop: "1px solid var(--hairline)", paddingTop: 10 }}>
          {tickedCount > 0 && (
            <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 2 }}>
              <button
                type="button"
                onClick={() => persist({})}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  fontSize: 12,
                  color: "var(--text-tertiary)",
                  background: "transparent",
                  border: "none",
                  padding: "2px 4px",
                  cursor: "pointer",
                }}
              >
                <RotateCcw size={12} aria-hidden />
                Reset ticks
              </button>
            </div>
          )}

          {items.map((item) => {
            const done = !!checked[item.key];
            const amount = formatGroceryAmount(item.quantity, item.unit);
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => toggleItem(item.key)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  width: "100%",
                  textAlign: "left",
                  padding: "8px 10px",
                  borderRadius: "var(--radius)",
                  background: "var(--surface-2)",
                  border: "1px solid transparent",
                  cursor: "pointer",
                  opacity: done ? 0.55 : 1,
                }}
              >
                <span
                  aria-hidden
                  style={{
                    width: 18,
                    height: 18,
                    borderRadius: 5,
                    border: done ? "1px solid var(--text-primary)" : "1px solid var(--hairline-strong, var(--hairline))",
                    background: done ? "var(--text-primary)" : "transparent",
                    color: "var(--surface-1)",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  {done && <Check size={12} strokeWidth={2.5} />}
                </span>
                <span
                  style={{
                    flex: 1,
                    minWidth: 0,
                    fontSize: 13.5,
                    color: "var(--text-primary)",
                    textDecoration: done ? "line-through" : "none",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {item.name}
                </span>
                {amount && (
                  <span style={{ fontSize: 12, color: "var(--text-secondary)", fontVariantNumeric: "tabular-nums", flexShrink: 0 }}>
                    {amount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </Card>
  );
}

function MealCard({
  meal,
  type,
  macroMode,
  planTitle,
}: {
  meal: MealInput;
  type: PlanType;
  macroMode: MacroMode | null;
  planTitle: string;
}) {
  const [pending, startTransition] = useTransition();
  const [logged, setLogged] = useState(false);

  const showMacros = type === "full" || (type === "macro" && macroMode === "per_meal");
  const totals = roundMacros(mealTotals(meal, type, macroMode));
  const canLog = showMacros && totals.calories > 0;

  const logNow = () => {
    const payload = plannedMealToLogPayload(meal, type, macroMode);
    startTransition(async () => {
      const res = await logPlannedMealAction({ ...payload, planTitle });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setLogged(true);
      toast.success(`Logged ${payload.name} (${payload.calories} kcal) to today’s diary.`);
    });
  };

  return (
    <Card style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <div style={{ fontSize: 14.5, fontWeight: 600, color: "var(--text-primary)" }}>{meal.name}</div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {showMacros && <MacroChip macros={totals} />}
          {canLog && (
            <button
              type="button"
              onClick={logNow}
              disabled={pending}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                padding: "5px 10px",
                borderRadius: 999,
                fontSize: 12,
                fontWeight: 500,
                cursor: pending ? "wait" : "pointer",
                border: logged ? "1px solid var(--hairline)" : "1px solid var(--text-primary)",
                background: logged ? "var(--surface-2)" : "var(--text-primary)",
                color: logged ? "var(--text-primary)" : "var(--surface-1)",
                opacity: pending ? 0.6 : 1,
                flexShrink: 0,
              }}
            >
              {logged ? <Check size={12} aria-hidden /> : <Plus size={12} aria-hidden />}
              {pending ? "Logging…" : logged ? "Logged" : "Log meal"}
            </button>
          )}
        </div>
      </div>

      {logged && (
        <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
          Added to today’s food diary.{" "}
          <Link href="/app/nutrition" style={{ color: "var(--text-primary)", textDecoration: "underline" }}>
            View diary
          </Link>
        </div>
      )}

      {meal.notes && <div style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>{meal.notes}</div>}
      {meal.foods.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {meal.foods.map((f, fi) => (
            <div key={fi} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", borderRadius: "var(--radius)", background: "var(--surface-2)" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13.5, color: "var(--text-primary)" }}>{f.name}</div>
                <div style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>
                  {f.quantity} {f.unit ?? ""}
                </div>
              </div>
              <div style={{ fontSize: 12, color: "var(--text-secondary)", flexShrink: 0 }}>{Math.round(f.calories)} kcal</div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function MacroStatCard({ macros }: { macros: Macros }) {
  return (
    <Card style={{ padding: 18 }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 12 }}>
        Daily targets
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10 }}>
        <Stat label="Kcal" value={macros.calories} />
        <Stat label="Protein" value={macros.protein} unit="g" />
        <Stat label="Carbs" value={macros.carbs} unit="g" />
        <Stat label="Fat" value={macros.fat} unit="g" />
      </div>
    </Card>
  );
}

function Stat({ label, value, unit }: { label: string; value: number; unit?: string }) {
  return (
    <div>
      <div style={{ fontFamily: "var(--font-heading), sans-serif", fontSize: 19, color: "var(--text-primary)" }}>
        {value}
        {unit ?? ""}
      </div>
      <div style={{ fontSize: 11, color: "var(--text-tertiary)" }}>{label}</div>
    </div>
  );
}

function MacroChip({ macros }: { macros: Macros }) {
  return (
    <span style={{ fontSize: 11.5, color: "var(--text-tertiary)", whiteSpace: "nowrap", flexShrink: 0 }}>
      {macros.calories} kcal · {macros.protein}P {macros.carbs}C {macros.fat}F
    </span>
  );
}

const emptyStyle: React.CSSProperties = { fontSize: 13.5, color: "var(--text-secondary)", textAlign: "center", padding: "16px 0" };
