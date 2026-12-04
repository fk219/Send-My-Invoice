import assert from "node:assert/strict";
import test from "node:test";
import { roundMoney, summarizeInvoice } from "./invoice-total.mjs";

const item = (quantity, unitPrice, taxable = true) => ({ quantity, unitPrice, taxable });

test("sums line items and applies shipping", () => {
  const result = summarizeInvoice({
    items: [item(2, 250), item(1, 100)],
    shipping: 25,
  });
  assert.equal(result.total, 625);
  assert.equal(result.balance, 625);
});

test("percent discount is spread across taxable goods before tax", () => {
  const result = summarizeInvoice({
    items: [item(1, 1000)],
    discountType: "percent",
    discountValue: 10,
    taxType: "percent",
    taxValue: 20,
  });
  assert.equal(result.total, 1080);
});

test("fixed discount reduces the taxable base proportionally", () => {
  const result = summarizeInvoice({
    items: [item(1, 500), item(1, 500, false)],
    discountType: "amount",
    discountValue: 200,
    taxType: "percent",
    taxValue: 10,
  });
  // 1000 - 200 + 10% of the discounted taxable half (400) = 840
  assert.equal(result.total, 840);
});

test("non-taxable lines stay out of the tax base", () => {
  const result = summarizeInvoice({
    items: [item(1, 100), item(1, 100, false)],
    taxType: "percent",
    taxValue: 25,
  });
  assert.equal(result.total, 225);
});

test("balance subtracts payments and can go negative for credits", () => {
  const result = summarizeInvoice({
    items: [item(1, 300)],
    amountPaid: 350,
  });
  assert.equal(result.total, 300);
  assert.equal(result.balance, -50);
});

test("amount tax is added once, not per line", () => {
  const result = summarizeInvoice({
    items: [item(2, 50), item(1, 100)],
    taxType: "amount",
    taxValue: 15,
  });
  assert.equal(result.total, 215);
});

test("empty invoices total zero", () => {
  const result = summarizeInvoice({ items: [] });
  assert.equal(result.total, 0);
  assert.equal(result.balance, 0);
});

test("money rounds to cents without float drift", () => {
  assert.equal(roundMoney(0.1 + 0.2), 0.3);
  const result = summarizeInvoice({ items: [item(3, 0.1)] });
  assert.equal(result.total, 0.3);
});
