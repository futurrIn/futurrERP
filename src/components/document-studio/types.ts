export type DocumentMode = 'quotation' | 'invoice' | 'receipt';

export interface LineItem {
  id: string;
  name: string;
  category: string;
  quantity: number;
  rate: number;
  amount: number;
}

export interface BankAccount {
  id: string;
  bankName: string;
  accountNumber: string;
  ifsc: string;
  accountHolder: string;
  upiId: string;
  label?: string;
  accountType?: 'Bank' | 'Cash';
  openingBalance?: number;
  isDefault?: boolean;
}

export interface BankDetails {
  id?: string;
  label?: string;
  bankName: string;
  accountNumber: string;
  ifsc: string;
  accountHolder: string;
  upiId: string;
}

export interface PaymentReceiptSummary {
  isPartialPayment: boolean;
  invoiceNumber: string;
  invoiceTotal: number;
  paidThisReceipt: number;
  totalPaidToDate: number;
  balanceRemaining: number;
  paymentMethod?: string;
  transactionId?: string;
  installmentLabel?: string;
}

export interface DocumentData {
  id?: number; // database record ID when editing an existing document
  isPaymentReceiptView?: boolean;
  paymentSummary?: PaymentReceiptSummary;
  mode: DocumentMode;
  documentNumber: string;
  issueDate: string;
  dueDate: string;
  
  // Client & Dispatch Details
  customerId?: string | number | null;
  customerName: string;
  customerCompany: string;
  customerAddress: string;
  customerEmail: string;
  customerPhone: string;
  customerGst: string;
  venue: string;
  bookingRef: string;
  
  // Line items & Financials
  items: LineItem[];
  transportCharges: number;
  discount: number;
  gstType: 'exempt' | 'cgst_sgst' | 'igst';
  gstRate: number; // e.g. 18
  
  // Branding & Signatures
  logoUrl: string;
  companyName: string;
  companyTagline: string;
  companyAddress?: string;
  brandPreset: 'Neo-Core' | 'Quantum AI' | 'Humanoid' | 'Cyber Shield';
  badgeBg: 'dark' | 'white' | 'clear';
  signatoryName: string;
  signatoryDesignation: string;
  signatureDataUrl?: string;
  
  // Terms & Bank Details
  termsAndConditions: string;
  bankDetails: BankDetails;

  // Server-generated PDF metadata (private Google Drive folder)
  pdfPath?: string | null;
  pdfDriveFileId?: string | null;
  pdfVersion?: number;
  pdfGeneratedAt?: string | null;
}
