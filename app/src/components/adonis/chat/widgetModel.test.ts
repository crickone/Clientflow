// Run: npm test -- src/components/adonis/chat/widgetModel.test.ts
import assert from "node:assert/strict";

import { formatChartValue, parseWidgetSpec } from "./widgetModel";

// 1. Metrics widget
{
  const spec = parseWidgetSpec(
    JSON.stringify({
      kind: "metrics",
      title: "This week at a glance",
      items: [
        { label: "Cash collected", value: "€4,280", delta: "+14%", tone: "positive" },
        { label: "No-shows", value: "3", delta: "-2", tone: "positive" },
      ],
    }),
  );
  assert.ok(spec && spec.kind === "metrics");
  assert.equal(spec.items.length, 2);
  assert.equal(spec.items[0].tone, "positive");
}

// 2. Bar and line charts
{
  const bar = parseWidgetSpec(
    JSON.stringify({
      kind: "chart",
      chartType: "bar",
      title: "Revenue by therapy",
      unitPrefix: "€",
      points: [
        { label: "Sports Massage", value: 1850 },
        { label: "HBOT", value: 1240 },
        { label: "Infrared", value: 780 },
      ],
    }),
  );
  assert.ok(bar && bar.kind === "chart" && bar.chartType === "bar");
  assert.equal(bar.points.length, 3);
  assert.equal(formatChartValue(1850, "€"), "€1,850");
  assert.equal(formatChartValue(42.5, undefined, "%"), "42.5%");

  // Single point rejected (need >= 2 points for a meaningful chart)
  assert.equal(
    parseWidgetSpec(JSON.stringify({ kind: "chart", title: "Bad", points: [{ label: "A", value: 1 }] })),
    null,
  );
}

// 3. Diff widget
{
  const diff = parseWidgetSpec(
    JSON.stringify({
      kind: "diff",
      title: "Proposed ad budget shift",
      rows: [
        { label: "Massage - Women", before: "€20/day", after: "€25/day", delta: "+€5" },
        { label: "HBOT - Men", before: "€20/day", after: "€15/day", delta: "-€5" },
      ],
    }),
  );
  assert.ok(diff && diff.kind === "diff");
  assert.equal(diff.beforeLabel, "Before");
  assert.equal(diff.afterLabel, "After");
  assert.equal(diff.rows.length, 2);
}

// 4. Checklist widget
{
  const list = parseWidgetSpec(
    JSON.stringify({
      kind: "checklist",
      title: "Weekend fill plan",
      items: [
        { label: "Text 3 regulars for Saturday 11am", detail: "WhatsApp ready in queue" },
        { label: "Confirm Sunday therapist rota", done: true },
      ],
    }),
  );
  assert.ok(list && list.kind === "checklist");
  assert.equal(list.items[0].done, false);
  assert.equal(list.items[1].done, true);
}

// 5. Invalid JSON or unknown widget kind returns null safely
assert.equal(parseWidgetSpec("{not valid json"), null);
assert.equal(parseWidgetSpec(JSON.stringify({ kind: "unknown", items: [] })), null);

console.log("widgetModel.test.ts: all assertions passed");
