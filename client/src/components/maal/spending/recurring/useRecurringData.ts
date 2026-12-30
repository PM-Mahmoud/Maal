import { useCallback, useEffect, useState } from "react";
import { listTransactions } from "@/lib/transactions.functions";
import { listBankPayments, listRecurring, type BankPayments, type CancelledItem, type RecurringItem } from "./api";

export type RecurringTxn = {
  id?: string | number;
  description?: string;
  merchant?: string;
  amount?: number | string;
  post_date?: string;
  category?: string;
  category_group?: string;
  relationship_type?: string;
  account_reference?: string | null;
  institution?: string;
};

export type RecurringData = {
  items: RecurringItem[];
  /** Items the member marked cancelled (no longer counted). */
  cancelled: CancelledItem[];
  transactions: RecurringTxn[];
  bankPayments: BankPayments;
  loading: boolean;
  /** Sections that failed (shown as errors, never as $0). */
  errors: { recurring?: boolean; transactions?: boolean; manual?: boolean; bankPayments?: boolean };
};

const NO_BANK_PAYMENTS: BankPayments = { scheduled: [], direct_debits: [], shortfalls: [] };

/** Recurring page data: merged recurring items + transactions (for the add picker and card repayments). */
export function useRecurringData() {
  const [data, setData] = useState<RecurringData>({ items: [], cancelled: [], transactions: [], bankPayments: NO_BANK_PAYMENTS, loading: true, errors: {} });

  const load = useCallback(async () => {
    const [rec, txn, bank] = await Promise.allSettled([listRecurring(), listTransactions({ months: 12 }), listBankPayments()]);
    setData({
      items: rec.status === "fulfilled" ? rec.value.items : [],
      cancelled: rec.status === "fulfilled" ? rec.value.cancelled : [],
      transactions: txn.status === "fulfilled" ? (txn.value as RecurringTxn[]) : [],
      bankPayments: bank.status === "fulfilled" ? bank.value : NO_BANK_PAYMENTS,
      loading: false,
      errors: {
        recurring: rec.status === "rejected",
        transactions: txn.status === "rejected",
        bankPayments: bank.status === "rejected",
        manual: rec.status === "fulfilled" && rec.value.manualError,
      },
    });
  }, []);

  useEffect(() => { void load(); }, [load]);
  return { ...data, reload: load };
}
