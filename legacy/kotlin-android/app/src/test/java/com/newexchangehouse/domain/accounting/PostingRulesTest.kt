package com.newexchangehouse.domain.accounting

import com.google.common.truth.Truth.assertThat
import com.newexchangehouse.core.utils.Money
import org.junit.Assert.assertThrows
import org.junit.Test
import java.time.LocalDate

/**
 * The brief's mandatory accounting scenarios (TEST 1–5) plus edge cases, verified at the ledger
 * level. Stock quantities (e.g. "remaining stock = 4") belong to the inventory module and are
 * tested there in Phase 2; here we verify the money side of the same scenarios.
 */
class PostingRulesTest {

    private var seq = 0
    private fun meta(date: LocalDate = LocalDate.of(2026, 12, 6)) =
        EntryMeta(id = "e${++seq}", businessId = "b1", branchId = "main", date = date, createdBy = "u1", createdAtMillis = 0)

    private fun rs(r: Long) = Money.ofRupees(r)
    private fun cash(r: Long) = listOf(Payment(PaymentMethod.CASH, rs(r)))

    private fun pnl(vararg e: JournalEntry) = FinancialCalculator.profitAndLoss(FinancialCalculator.netsOf(e.toList()))
    private fun pos(vararg e: JournalEntry) = FinancialCalculator.position(FinancialCalculator.netsOf(e.toList()))
    private fun party(account: LedgerAccount, id: String, vararg e: JournalEntry) =
        FinancialCalculator.partyBalance(FinancialCalculator.netsOf(e.toList(), byParty = true), account, id)

    // ---- TEST 1: NEW STOCK -----------------------------------------------------------------

    @Test
    fun `test1 new stock - buy 5 cupboards at 5000, sell one at 7000`() {
        val opening = PostingRules.openingBalances(meta(), mapOf(PaymentMethod.CASH to rs(50_000)))
        val purchase = PostingRules.purchase(meta(), supplierId = "sup1", goodsCost = rs(5_000) * 5, payments = cash(25_000))
        val sale = PostingRules.sale(meta(), customerId = null, items = listOf(SaleItem.Owned(rs(7_000), cost = rs(5_000))), payments = cash(7_000))

        assertThat(purchase.amount).isEqualTo(rs(25_000))
        val p = pnl(opening, purchase, sale)
        assertThat(p.costOfGoodsSold).isEqualTo(rs(5_000))
        assertThat(p.revenue).isEqualTo(rs(7_000))
        assertThat(p.grossProfit).isEqualTo(rs(2_000))
        // Remaining 4 cupboards stay in inventory at cost; unsold stock is NOT COGS.
        assertThat(pos(opening, purchase, sale).inventoryValue).isEqualTo(rs(20_000))
        assertThat(pos(opening, purchase, sale).cash).isEqualTo(rs(50_000 - 25_000 + 7_000))
    }

    @Test
    fun `purchase extra costs are capitalised into inventory, not expensed`() {
        val purchase = PostingRules.purchase(meta(), "sup1", goodsCost = rs(10_000), extraCosts = rs(500), payments = cash(10_500))
        assertThat(pos(purchase).inventoryValue).isEqualTo(rs(10_500))
        assertThat(pnl(purchase).operatingExpenses).isEqualTo(Money.ZERO)
        assertThat(pnl(purchase).netProfit).isEqualTo(Money.ZERO)
    }

    // ---- TEST 2: DIRECT SECOND-HAND PURCHASE -----------------------------------------------

    @Test
    fun `test2 second hand - buy at 1000, sell at 1500, gross profit 500`() {
        val buy = PostingRules.secondHandPurchase(meta(), sellerId = "seller1", purchasePrice = rs(1_000), payments = cash(1_000))
        val sell = PostingRules.sale(meta(), null, listOf(SaleItem.Owned(rs(1_500), cost = rs(1_000))), payments = cash(1_500))
        assertThat(pnl(buy, sell).grossProfit).isEqualTo(rs(500))
        assertThat(pos(buy, sell).inventoryValue).isEqualTo(Money.ZERO)
    }

    @Test
    fun `second hand total cost includes repair transport loading and other`() {
        val buy = PostingRules.secondHandPurchase(
            meta(), "seller1", purchasePrice = rs(1_000), repairCost = rs(200), transportCost = rs(100),
            loadingCost = rs(50), otherCost = rs(25), payments = cash(1_375),
        )
        assertThat(buy.amount).isEqualTo(rs(1_375))
        val sell = PostingRules.sale(meta(), null, listOf(SaleItem.Owned(rs(2_000), cost = rs(1_375))), payments = cash(2_000))
        assertThat(pnl(buy, sell).grossProfit).isEqualTo(rs(625))
    }

    @Test
    fun `second hand partial seller payment leaves payable to seller`() {
        val buy = PostingRules.secondHandPurchase(meta(), "seller1", purchasePrice = rs(3_000), payments = cash(1_000))
        assertThat(party(LedgerAccount.PAYABLES, "seller1", buy)).isEqualTo(rs(2_000))
        val pay = PostingRules.supplierPayment(meta(), "seller1", cash(2_000))
        assertThat(party(LedgerAccount.PAYABLES, "seller1", buy, pay)).isEqualTo(Money.ZERO)
    }

    // ---- TEST 3: CONSIGNMENT ---------------------------------------------------------------

    @Test
    fun `test3 consignment - margin 500, owner payable 1000, payouts 600 then 400`() {
        val sale = PostingRules.sale(
            meta(), null, listOf(SaleItem.Consignment(rs(1_500), ownerId = "ravi", ownerAmount = rs(1_000))), payments = cash(1_500),
        )
        // Shop margin is the only earning; the full 1500 is never shop revenue or profit.
        assertThat(pnl(sale).revenue).isEqualTo(rs(500))
        assertThat(pnl(sale).consignmentCommission).isEqualTo(rs(500))
        assertThat(pnl(sale).salesRevenue).isEqualTo(Money.ZERO)
        assertThat(pnl(sale).netProfit).isEqualTo(rs(500))
        assertThat(pos(sale).ownerPayable).isEqualTo(rs(1_000))
        assertThat(party(LedgerAccount.OWNER_PAYABLE, "ravi", sale)).isEqualTo(rs(1_000))
        // Consignment goods were never shop inventory.
        assertThat(pos(sale).inventoryValue).isEqualTo(Money.ZERO)
        assertThat(pnl(sale).costOfGoodsSold).isEqualTo(Money.ZERO)

        val payout1 = PostingRules.consignmentPayout(meta(), "ravi", cash(600))
        assertThat(party(LedgerAccount.OWNER_PAYABLE, "ravi", sale, payout1)).isEqualTo(rs(400))

        val payout2 = PostingRules.consignmentPayout(meta(), "ravi", cash(400))
        assertThat(party(LedgerAccount.OWNER_PAYABLE, "ravi", sale, payout1, payout2)).isEqualTo(Money.ZERO)

        // Payouts settle the liability: profit is still 500, not 500 − 1000.
        val all = pnl(sale, payout1, payout2)
        assertThat(all.netProfit).isEqualTo(rs(500))
        assertThat(all.operatingExpenses).isEqualTo(Money.ZERO)
        // Cash: +1500 − 600 − 400 = 500 (= the shop's margin).
        assertThat(pos(sale, payout1, payout2).cash).isEqualTo(rs(500))
    }

    @Test
    fun `consignment sold below agreed amount - owner still owed in full, shop absorbs shortfall`() {
        val sale = PostingRules.sale(meta(), null, listOf(SaleItem.Consignment(rs(900), "ravi", rs(1_000))), payments = cash(900))
        assertThat(pos(sale).ownerPayable).isEqualTo(rs(1_000))
        assertThat(pnl(sale).revenue).isEqualTo(rs(-100))
    }

    @Test
    fun `mixed cart of owned and consignment goods`() {
        val sale = PostingRules.sale(
            meta(), null,
            listOf(SaleItem.Owned(rs(7_000), cost = rs(5_000)), SaleItem.Consignment(rs(1_500), "ravi", rs(1_000))),
            payments = cash(8_500),
        )
        val p = pnl(sale)
        assertThat(sale.amount).isEqualTo(rs(8_500))
        assertThat(p.revenue).isEqualTo(rs(7_500))
        assertThat(p.grossProfit).isEqualTo(rs(2_500))
        assertThat(pos(sale).ownerPayable).isEqualTo(rs(1_000))
    }

    // ---- TEST 4: CUSTOMER CREDIT -----------------------------------------------------------

    @Test
    fun `test4 customer credit - sell 10000, customer pays 4000, outstanding 6000`() {
        val sale = PostingRules.sale(meta(), "cust1", listOf(SaleItem.Owned(rs(10_000), cost = rs(7_000))), payments = cash(4_000))
        assertThat(party(LedgerAccount.RECEIVABLES, "cust1", sale)).isEqualTo(rs(6_000))
        assertThat(pos(sale).receivables).isEqualTo(rs(6_000))
        // Outstanding is not cash.
        assertThat(pos(sale).cash).isEqualTo(rs(4_000))
        // Revenue is recognised in full on the sale.
        assertThat(pnl(sale).revenue).isEqualTo(rs(10_000))

        val receipt = PostingRules.customerReceipt(meta(), "cust1", listOf(Payment(PaymentMethod.UPI, rs(2_500))))
        assertThat(party(LedgerAccount.RECEIVABLES, "cust1", sale, receipt)).isEqualTo(rs(3_500))
        // Collecting a receivable is not new revenue.
        assertThat(pnl(sale, receipt).revenue).isEqualTo(rs(10_000))
    }

    @Test
    fun `credit sale to walk-in customer is rejected`() {
        assertThrows(PostingException::class.java) {
            PostingRules.sale(meta(), null, listOf(SaleItem.Owned(rs(1_000), rs(500))), payments = cash(400))
        }
    }

    @Test
    fun `split payment across cash upi and bank`() {
        val sale = PostingRules.sale(
            meta(), null, listOf(SaleItem.Owned(rs(10_000), rs(6_000))),
            payments = listOf(Payment(PaymentMethod.CASH, rs(2_000)), Payment(PaymentMethod.UPI, rs(3_000)), Payment(PaymentMethod.BANK, rs(5_000))),
        )
        val p = pos(sale)
        assertThat(p.cash).isEqualTo(rs(2_000))
        assertThat(p.upi).isEqualTo(rs(3_000))
        assertThat(p.bank).isEqualTo(rs(5_000))
        assertThat(p.receivables).isEqualTo(Money.ZERO)
    }

    @Test
    fun `overpayment is rejected`() {
        assertThrows(PostingException::class.java) {
            PostingRules.sale(meta(), "c", listOf(SaleItem.Owned(rs(1_000), rs(500))), payments = cash(1_001))
        }
    }

    // ---- TEST 5: EXPENSE -------------------------------------------------------------------

    @Test
    fun `test5 expense of 5000 reduces cash and net profit`() {
        val opening = PostingRules.openingBalances(meta(), mapOf(PaymentMethod.CASH to rs(20_000), PaymentMethod.BANK to rs(10_000)))
        val expense = PostingRules.expense(meta(), "rent", rs(5_000), PaymentMethod.CASH)
        assertThat(pos(opening, expense).cash).isEqualTo(rs(15_000))
        assertThat(pos(opening, expense).bank).isEqualTo(rs(10_000))
        assertThat(pnl(opening, expense).netProfit).isEqualTo(rs(-5_000))
        assertThat(pnl(opening, expense).operatingExpenses).isEqualTo(rs(5_000))
        // Opening balance is equity, not income.
        assertThat(pnl(opening).revenue).isEqualTo(Money.ZERO)
    }

    // ---- Other accounting rules ------------------------------------------------------------

    @Test
    fun `supplier credit purchase and partial payments`() {
        val purchase = PostingRules.purchase(meta(), "sup1", goodsCost = rs(30_000), payments = cash(10_000))
        assertThat(party(LedgerAccount.PAYABLES, "sup1", purchase)).isEqualTo(rs(20_000))
        // Supplier outstanding is not an expense.
        assertThat(pnl(purchase).operatingExpenses).isEqualTo(Money.ZERO)
        val p1 = PostingRules.supplierPayment(meta(), "sup1", cash(5_000))
        val p2 = PostingRules.supplierPayment(meta(), "sup1", listOf(Payment(PaymentMethod.BANK, rs(15_000))))
        assertThat(party(LedgerAccount.PAYABLES, "sup1", purchase, p1, p2)).isEqualTo(Money.ZERO)
    }

    @Test
    fun `gst collected is a liability not revenue`() {
        val sale = PostingRules.sale(meta(), null, listOf(SaleItem.Owned(rs(1_000), rs(600))), tax = rs(180), payments = cash(1_180))
        assertThat(pnl(sale).revenue).isEqualTo(rs(1_000))
        assertThat(pos(sale).gstPayable).isEqualTo(rs(180))
        assertThat(sale.amount).isEqualTo(rs(1_180))
    }

    @Test
    fun `claimable gst on purchase offsets gst payable`() {
        val purchase = PostingRules.purchase(meta(), "sup1", goodsCost = rs(1_000), claimableTax = rs(50), payments = cash(1_050))
        val sale = PostingRules.sale(meta(), null, listOf(SaleItem.Owned(rs(1_500), rs(1_000))), tax = rs(180), payments = cash(1_680))
        assertThat(pos(purchase, sale).gstPayable).isEqualTo(rs(130))
        assertThat(pos(purchase).inventoryValue).isEqualTo(rs(1_000))
    }

    @Test
    fun `transfer between accounts is neither income nor expense`() {
        val opening = PostingRules.openingBalances(meta(), mapOf(PaymentMethod.CASH to rs(10_000)))
        val transfer = PostingRules.transfer(meta(), PaymentMethod.CASH, PaymentMethod.BANK, rs(4_000))
        assertThat(pos(opening, transfer).cash).isEqualTo(rs(6_000))
        assertThat(pos(opening, transfer).bank).isEqualTo(rs(4_000))
        val p = pnl(opening, transfer)
        assertThat(p.revenue).isEqualTo(Money.ZERO)
        assertThat(p.netProfit).isEqualTo(Money.ZERO)
        assertThrows(PostingException::class.java) { PostingRules.transfer(meta(), PaymentMethod.CASH, PaymentMethod.CASH, rs(1)) }
    }

    @Test
    fun `reversal exactly cancels a cancelled sale including consignment and receivable`() {
        val sale = PostingRules.sale(
            meta(), "cust1",
            listOf(SaleItem.Owned(rs(7_000), rs(5_000)), SaleItem.Consignment(rs(1_500), "ravi", rs(1_000))),
            tax = rs(100), payments = cash(3_000),
        )
        val rev = PostingRules.reversal(meta(), sale)
        assertThat(rev.reversesEntryId).isEqualTo(sale.id)
        val nets = FinancialCalculator.netsOf(listOf(sale, rev), byParty = true)
        assertThat(nets.all { it.net == Money.ZERO }).isTrue()
        assertThrows(PostingException::class.java) { PostingRules.reversal(meta(), rev) }
    }

    @Test
    fun `every builder produces balanced entries`() {
        val entries = listOf(
            PostingRules.openingBalances(meta(), mapOf(PaymentMethod.CASH to rs(1), PaymentMethod.UPI to rs(2))),
            PostingRules.purchase(meta(), "s", rs(100), rs(7), rs(18), cash(50)),
            PostingRules.sale(meta(), "c", listOf(SaleItem.Owned(rs(100), rs(60))), rs(18), rs(10), cash(20)),
            PostingRules.consignmentPayout(meta(), "o", cash(5)),
            PostingRules.expense(meta(), "misc", Money(1), PaymentMethod.UPI),
        )
        entries.forEach { assertThat(it.totalDebit).isEqualTo(it.totalCredit) }
    }

    @Test
    fun `validator rejects unbalanced or malformed entries`() {
        val base = PostingRules.expense(meta(), "misc", rs(10), PaymentMethod.CASH)
        assertThrows(UnbalancedEntryException::class.java) {
            JournalValidator.validate(base.copy(lines = listOf(base.lines[0], base.lines[1].copy(credit = rs(9)))))
        }
        assertThrows(UnbalancedEntryException::class.java) {
            JournalValidator.validate(base.copy(lines = listOf(JournalLine(LedgerAccount.CASH, debit = rs(1), credit = rs(1)), base.lines[1])))
        }
        assertThrows(UnbalancedEntryException::class.java) {
            JournalValidator.validate(base.copy(type = EntryType.REVERSAL, reversesEntryId = null))
        }
    }

    @Test
    fun `negative and zero amounts are rejected`() {
        assertThrows(PostingException::class.java) { PostingRules.expense(meta(), "x", Money.ZERO, PaymentMethod.CASH) }
        assertThrows(PostingException::class.java) { PostingRules.openingBalances(meta(), mapOf(PaymentMethod.CASH to Money(-1))) }
        assertThrows(PostingException::class.java) { PostingRules.consignmentPayout(meta(), "o", cash(0)) }
        assertThrows(PostingException::class.java) { PostingRules.sale(meta(), null, emptyList()) }
    }
}
