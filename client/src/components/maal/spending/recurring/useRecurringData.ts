import { useCallback, useEffect, useState } from "react";
import { firstDayOfMonths } from "@/lib/transactions.functions";
import { getTransactionRows } from "@/lib/spending-data";
import { CARD_DAYS, isoDay } from "../../../../../../shared/recurring.mjs";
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
  /** The member has transactions in the last MONTHS months. */
  any: boolean;
  /** Recent credit card repayments. */
  repayments: RecurringTxn[];
  bankPayments: BankPayments;
  loading: boolean;
  /** Sections that failed (shown as errors, never as $0). */
  errors: { recurring?: boolean; transactions?: boolean; repayments?: boolean; manual?: boolean; bankPayments?: boolean };
};

const NO_BANK_PAYMENTS: BankPayments = { scheduled: [], direct_debits: [], shortfalls: [] };

/** How far back a transaction can be picked from, this month included. */
export const MONTHS = 12;

/** Recurring page data: merged recurring items, what the bank has scheduled and card repayments. */
export function useRecurringData() {
  const [data, setData] = useState<RecurringData>({ items: [], cancelled: [], any: false, repayments: [], bankPayments: NO_BANK_PAYMENTS, loading: true, errors: {} });

  const load = useCallback(async () => {
    const now = new Date();
    const to = isoDay(now);
    const [rec, txn, cards, bank] = await Promise.allSettled([
      listRecurring(),
      getTransactionRows({ from: firstDayOfMonths(MONTHS), to, latest: 1 }),
      getTransactionRows({ from: isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - CARD_DAYS)), to, category: "Credit Card Payments" }),
      listBankPayments(),
    ]);
    setData({
      items: rec.status === "fulfilled" ? rec.value.items : [],
      cancelled: rec.status === "fulfilled" ? rec.value.cancelled : [],
      any: txn.status === "fulfilled" && txn.value.rows.length > 0,
      repayments: cards.status === "fulfilled" ? cards.value.rows : [],
      bankPayments: bank.status === "fulfilled" ? bank.value : NO_BANK_PAYMENTS,
      loading: false,
      errors: {
        recurring: rec.status === "rejected",
        transactions: txn.status === "rejected",
        repayments: cards.status === "rejected",
        bankPayments: bank.status === "rejected",
        manual: rec.status === "fulfilled" && rec.value.manualError,
      },
    });
  }, []);

  useEffect(() => { void load(); }, [load]);
  return { ...data, reload: load };
}
