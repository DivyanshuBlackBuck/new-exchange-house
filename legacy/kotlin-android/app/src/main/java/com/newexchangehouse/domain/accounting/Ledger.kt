package com.newexchangehouse.domain.accounting

import com.newexchangehouse.core.utils.Money
import java.time.LocalDate

/**
 * Double-entry bookkeeping core.
 *
 * Every financial event in the app (purchase, sale, payment, payout, expense, transfer, return)
 * is recorded as ONE immutable [JournalEntry] whose lines balance (total debit == total credit).
 * Dashboards and reports are computed from these lines only — never from hardcoded numbers or
 * from editable document totals. Corrections are made with an explicit reversal entry, so
 * financial history is never silently changed or deleted.
 *
 * Why double entry? It makes the critical business rules structural instead of "remembered":
 *  - Consignment money owed to the owner is a LIABILITY line, so it can never appear as revenue.
 *  - Paying the owner reduces that liability; it is not an expense, so it can't be double counted.
 *  - Credit sales go to Receivables, not Cash. Supplier credit goes to Payables, not Expenses.
 *  - GST collected is a liability, not revenue. Transfers between Cash/Bank/UPI touch no P&L account.
 */
enum class AccountType(val debitNormal: Boolean) {
    ASSET(true), LIABILITY(false), EQUITY(false), INCOME(false), EXPENSE(true)
}

/**
 * System chart of accounts. The [code] is persisted (Room + Firestore) and must never change.
 * Sub-ledgers (per customer / supplier / consignment owner) use [JournalLine.partyId] on the
 * control accounts RECEIVABLES / PAYABLES / OWNER_PAYABLE.
 */
enum class LedgerAccount(val code: String, val type: AccountType) {
    CASH("1000", AccountType.ASSET),
    BANK("1010", AccountType.ASSET),
    UPI("1020", AccountType.ASSET),
    RECEIVABLES("1100", AccountType.ASSET),
    INVENTORY("1200", AccountType.ASSET),            // shop-owned stock only (new + second-hand)
    GST_INPUT("1300", AccountType.ASSET),            // input tax credit
    SUPPLIER_ADVANCES("1400", AccountType.ASSET),

    PAYABLES("2000", AccountType.LIABILITY),         // suppliers & second-hand sellers
    OWNER_PAYABLE("2100", AccountType.LIABILITY),    // consignment owners
    GST_OUTPUT("2200", AccountType.LIABILITY),       // GST collected from customers
    CUSTOMER_ADVANCES("2300", AccountType.LIABILITY),// order advances / customer credit

    CAPITAL("3000", AccountType.EQUITY),
    OPENING_BALANCE_EQUITY("3900", AccountType.EQUITY),
    DRAWINGS("3100", AccountType.EQUITY),

    SALES_REVENUE("4000", AccountType.INCOME),       // sale of shop-owned goods
    CONSIGNMENT_COMMISSION("4100", AccountType.INCOME), // shop margin on consignment sales
    DELIVERY_INCOME("4200", AccountType.INCOME),
    OTHER_INCOME("4900", AccountType.INCOME),

    COST_OF_GOODS_SOLD("5000", AccountType.EXPENSE),
    STOCK_LOSS("5100", AccountType.EXPENSE),         // authorised write-downs / shrinkage
    OPERATING_EXPENSES("6000", AccountType.EXPENSE); // category is stored on the line

    companion object {
        private val byCode = entries.associateBy { it.code }
        fun fromCode(code: String): LedgerAccount =
            byCode[code] ?: throw IllegalArgumentException("Unknown ledger account $code")
        val moneyAccounts = listOf(CASH, BANK, UPI)
    }
}

enum class PaymentMethod(val code: String, val account: LedgerAccount) {
    CASH("cash", LedgerAccount.CASH),
    UPI("upi", LedgerAccount.UPI),
    BANK("bank", LedgerAccount.BANK);
    companion object { fun fromCode(c: String) = entries.first { it.code == c } }
}

/**
 * Kind of financial event. Stored as [code]; firestore.rules restricts which roles may create
 * each type, so keep codes in sync with the rules file.
 */
enum class EntryType(val code: String) {
    OPENING_BALANCE("opening_balance"),
    CAPITAL("capital"),
    DRAWINGS("drawings"),
    PURCHASE("purchase"),
    PURCHASE_RETURN("purchase_return"),
    SUPPLIER_PAYMENT("supplier_payment"),
    SECOND_HAND_PURCHASE("second_hand_purchase"),
    SALE("sale"),
    SALE_RETURN("sale_return"),
    CUSTOMER_RECEIPT("customer_receipt"),
    REFUND("refund"),
    CONSIGNMENT_PAYOUT("consignment_payout"),
    EXPENSE("expense"),
    TRANSFER("transfer"),
    STOCK_ADJUSTMENT("stock_adjustment"),
    REVERSAL("reversal");

    companion object {
        private val byCode = entries.associateBy { it.code }
        fun fromCode(code: String): EntryType =
            byCode[code] ?: throw IllegalArgumentException("Unknown entry type $code")
    }
}

data class JournalLine(
    val account: LedgerAccount,
    val debit: Money = Money.ZERO,
    val credit: Money = Money.ZERO,
    /** Customer / supplier / consignment-owner id for sub-ledger balances. */
    val partyId: String? = null,
    /** Free-form dimension, e.g. expense category code. Never user-facing translated text. */
    val tag: String? = null,
) {
    /** Signed amount: positive = net debit. */
    val net: Money get() = debit - credit
}

data class JournalEntry(
    val id: String,
    val businessId: String,
    val branchId: String,
    val type: EntryType,
    val date: LocalDate,
    /** Headline document amount (invoice total, purchase total…) for summary measures. */
    val amount: Money,
    val lines: List<JournalLine>,
    /** Id of the source document (sale id, purchase id…) — groups entries for one document. */
    val sourceId: String? = null,
    val narration: String = "",
    val reversesEntryId: String? = null,
    val createdBy: String,
    val createdAtMillis: Long,
) {
    val totalDebit: Money get() = lines.fold(Money.ZERO) { a, l -> a + l.debit }
    val totalCredit: Money get() = lines.fold(Money.ZERO) { a, l -> a + l.credit }
}

class UnbalancedEntryException(message: String) : IllegalArgumentException(message)

object JournalValidator {
    const val MAX_LINES = 200

    /** Throws [UnbalancedEntryException] if the entry would corrupt the books. */
    fun validate(entry: JournalEntry) {
        if (entry.lines.size < 2) throw UnbalancedEntryException("An entry needs at least two lines")
        if (entry.lines.size > MAX_LINES) throw UnbalancedEntryException("Too many lines")
        entry.lines.forEachIndexed { i, l ->
            if (l.debit.isNegative || l.credit.isNegative) throw UnbalancedEntryException("Line $i has a negative amount")
            if (l.debit.isPositive == l.credit.isPositive) {
                throw UnbalancedEntryException("Line $i must have exactly one of debit or credit")
            }
        }
        if (entry.totalDebit != entry.totalCredit) {
            throw UnbalancedEntryException("Debits ${entry.totalDebit} != credits ${entry.totalCredit}")
        }
        if (entry.amount.isNegative) throw UnbalancedEntryException("Amount cannot be negative")
        if (entry.type == EntryType.REVERSAL && entry.reversesEntryId == null) {
            throw UnbalancedEntryException("A reversal must reference the entry it reverses")
        }
    }
}
