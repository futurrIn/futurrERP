import { DocumentData } from '../types';
import {
  calculateTotals,
  formatINR as sharedFormatINR,
  type CalculationResult
} from '../../../../shared/quotation';

export type { CalculationResult };

export function calculateDocumentTotals(data: DocumentData): CalculationResult {
  return calculateTotals({
    items: data.items || [],
    transportCharges: data.transportCharges,
    discount: data.discount,
    gstType: data.gstType,
    gstRate: data.gstRate
  });
}

export const formatINR = sharedFormatINR;

