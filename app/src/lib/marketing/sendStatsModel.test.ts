// Run: npm test -- src/lib/marketing/sendStatsModel.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { openRatePct, clickRatePct, sendStats } from "./sendStatsModel";

const send = (id: number, status: string) => ({ id, status });
const ev = (sendId: number, event: string) => ({ sendId, event });

test("a send opened then clicked counts in delivered, opened and clicked", () => {
  const s = sendStats([send(1, "clicked")], [ev(1, "delivered"), ev(1, "opened"), ev(1, "clicked")]);
  assert.equal(s.sent, 1);
  assert.equal(s.delivered, 1);
  assert.equal(s.opened, 1);
  assert.equal(s.clicked, 1);
});

test("counts are by distinct send: three opens of one email are one open", () => {
  const s = sendStats([send(1, "opened"), send(2, "delivered")], [ev(1, "delivered"), ev(1, "opened"), ev(1, "opened"), ev(1, "opened"), ev(2, "delivered")]);
  assert.equal(s.delivered, 2);
  assert.equal(s.opened, 1);
});

test("sent is every send less the failed ones", () => {
  const s = sendStats([send(1, "sent"), send(2, "failed"), send(3, "delivered"), send(4, "bounced")], [ev(3, "delivered")]);
  assert.equal(s.sent, 3);
  assert.equal(s.failed, 1);
  assert.equal(s.bounced, 1);
  assert.equal(s.delivered, 1);
});

test("a send that was delivered and opened, then unsubscribed, still counts as delivered and opened", () => {
  const s = sendStats([send(1, "unsubscribed")], [ev(1, "delivered"), ev(1, "opened"), ev(1, "unsubscribed")]);
  assert.equal(s.delivered, 1);
  assert.equal(s.opened, 1);
  assert.equal(s.unsubscribed, 1);
});

test("a complaint is counted once and implies delivery", () => {
  const s = sendStats([send(1, "complained")], [ev(1, "complained")]);
  assert.equal(s.complained, 1);
  assert.equal(s.delivered, 1);
});

test("sends from before the event log count from their status", () => {
  const s = sendStats([send(1, "clicked"), send(2, "opened"), send(3, "delivered"), send(4, "sent"), send(5, "unsubscribed")], []);
  assert.equal(s.clicked, 1);
  assert.equal(s.opened, 2, "a click implies an open");
  assert.equal(s.delivered, 4, "opened, clicked and unsubscribed imply delivered");
  assert.equal(s.unsubscribed, 1);
});

test("a click with no open event (images off) counts as an open", () => {
  const s = sendStats([send(1, "clicked")], [ev(1, "delivered"), ev(1, "clicked")]);
  assert.equal(s.opened, 1);
});

test("events for sends outside the list and events with no send are ignored", () => {
  const s = sendStats([send(1, "sent")], [ev(9, "delivered"), { sendId: null, event: "opened" }]);
  assert.equal(s.delivered, 0);
  assert.equal(s.opened, 0);
});

test("a temporary failure webhook (event 'failed') is not a bounce; the status says bounced", () => {
  const s = sendStats([send(1, "bounced"), send(2, "delivered")], [ev(1, "failed"), ev(2, "failed"), ev(2, "delivered")]);
  assert.equal(s.bounced, 1);
  assert.equal(s.delivered, 1);
});

test("no sends: all zero, rates null", () => {
  const s = sendStats([], []);
  assert.deepEqual(s, { sent: 0, delivered: 0, opened: 0, clicked: 0, bounced: 0, complained: 0, unsubscribed: 0, failed: 0 });
  assert.equal(openRatePct(s), null);
  assert.equal(clickRatePct(s), null);
});

test("rates are over delivered", () => {
  const s = { sent: 10, delivered: 8, opened: 4, clicked: 2, bounced: 2, complained: 0, unsubscribed: 0, failed: 0 };
  assert.equal(openRatePct(s), 50);
  assert.equal(clickRatePct(s), 25);
});
