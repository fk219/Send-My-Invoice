
export type TemplateType = 'modern' | 'classic' | 'minimal' | 'corporate' | 'studio';

export interface Profile {
  id: string;
  name: string;
  email: string;
  address: string;
  logoUrl: string;
  brandColor: string;
  taxId?: string;
  phoneNumber?: string;
  currency: string;
  defaultPaymentLink?: string;
  invoiceFormat: string; // e.g., 'INV-{YYYY}-{NNNN}'
  fontFamily?: 'sans' | 'serif' | 'mono';
  website?: string;
  autoReminders?: boolean;
  reminderOffsets?: number[];
}

export interface Client {
  id: string;
  name: string;
  email: string;
  address: string;
}

export interface LineItem {
  id: string;
  description: string;
  details?: string; // Multiline additional details
  quantity: number;
  unitPrice: number;
  taxable?: boolean; // Line-item level tax
}

export type PaymentTerms = 'due_on_receipt' | 'net_15' | 'net_30' | 'net_60' | 'custom';

export type InvoiceStatus = 'draft' | 'sent' | 'paid' | 'overdue' | 'partial';

export type RecurrenceFrequency = 'weekly' | 'monthly' | 'quarterly';

export type InvoiceRecurrence = {
  frequency: RecurrenceFrequency;
  nextRunDate: string;
  active: boolean;
};

export interface InvoiceLabel {
  title: string;
  subtitle: string;
  billTo: string;
  shipTo: string;
  date: string;
  dueDate: string;
  poNumber: string;
  paymentTerms: string;
  item: string;
  quantity: string;
  rate: string;
  amount: string;
  subtotal: string;
  discount: string;
  tax: string;
  shipping: string;
  total: string;
  amountPaid: string;
  balanceDue: string;
  notes: string;
  terms: string;
}

export interface Invoice {
  id: string;
  number: string;
  clientId: string;
  issueDate: string;
  dueDate: string;
  poNumber?: string;
  status: InvoiceStatus;
  items: LineItem[];
  notes?: string;
  terms?: string;

  // Financials
  currency: string;
  paymentTermType?: PaymentTerms;
  taxRate: number; // Kept for backward compatibility, but we'll use taxValue/taxType primarily
  taxType: 'percent' | 'amount';
  taxValue: number;
  discountType: 'percent' | 'amount';
  discountValue: number;
  shipping: number;
  amountPaid: number;

  // Visuals
  template: TemplateType;
  layout?: 'portrait' | 'landscape';
  paymentLink?: string;

  // Custom Labels
  labels: InvoiceLabel;

  // Reminder history (populated by the API, not stored in the invoice JSON)
  lastRemindedAt?: string | null;
  reminderCount?: number;
  reminderStatus?: string | null;
  autoRemind?: boolean;

  // Recurring schedule (populated by the API)
  recurrence?: InvoiceRecurrence | null;
}

export interface InvoiceSummary {
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  shipping: number;
  total: number;
  amountPaid: number;
  balanceDue: number;
}
