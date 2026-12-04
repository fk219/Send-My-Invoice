/** Money rules shared by the API and its tests. All amounts are decimal. */
export function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

/** Server-side invoice totals. Mirrors services/invoiceMath.ts. */
export function summarizeInvoice(invoice) {
  const items = Array.isArray(invoice.items) ? invoice.items : [];
  const subtotal = items.reduce(
    (sum, item) => sum + Number(item.quantity || 0) * Number(item.unitPrice || 0),
    0,
  );
  const taxableSubtotal = items.reduce((sum, item) => {
    const taxable = item.taxable !== false;
    return sum + (taxable ? Number(item.quantity || 0) * Number(item.unitPrice || 0) : 0);
  }, 0);
  const discountAmount =
    invoice.discountType === "percent"
      ? subtotal * (Number(invoice.discountValue || 0) / 100)
      : Number(invoice.discountValue || 0);
  const discountRatio = subtotal > 0 ? discountAmount / subtotal : 0;
  const taxableAfterDiscount = taxableSubtotal * (1 - discountRatio);
  const taxAmount =
    invoice.taxType === "percent"
      ? taxableAfterDiscount * (Number(invoice.taxValue || 0) / 100)
      : Number(invoice.taxValue || 0);
  const shipping = Number(invoice.shipping || 0);
  const total = roundMoney(subtotal - discountAmount + taxAmount + shipping);
  const amountPaid = Number(invoice.amountPaid || 0);
  return { total, balance: roundMoney(total - amountPaid) };
}
