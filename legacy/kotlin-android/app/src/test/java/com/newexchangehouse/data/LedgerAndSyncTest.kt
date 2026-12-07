package com.newexchangehouse.data

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.google.common.truth.Truth.assertThat
import com.google.firebase.firestore.FirebaseFirestoreException
import com.newexchangehouse.core.common.AppResult
import com.newexchangehouse.core.common.TimeProvider
import com.newexchangehouse.core.constants.FirestorePaths
import com.newexchangehouse.core.security.Role
import com.newexchangehouse.core.utils.Money
import com.newexchangehouse.data.local.AppDatabase
import com.newexchangehouse.data.local.entity.SyncOpStatus
import com.newexchangehouse.data.remote.JournalEntryDto
import com.newexchangehouse.data.repository.LedgerRepositoryImpl
import com.newexchangehouse.data.sync.PulledPage
import com.newexchangehouse.data.sync.RemoteCursor
import com.newexchangehouse.data.sync.RemoteSyncDataSource
import com.newexchangehouse.data.sync.SyncEngine
import com.newexchangehouse.data.sync.SyncOutcome
import com.newexchangehouse.data.sync.SyncRequester
import com.newexchangehouse.domain.accounting.EntryMeta
import com.newexchangehouse.domain.accounting.Payment
import com.newexchangehouse.domain.accounting.PaymentMethod
import com.newexchangehouse.domain.accounting.PostingRules
import com.newexchangehouse.domain.accounting.SaleItem
import com.newexchangehouse.domain.model.DashboardPeriod
import com.newexchangehouse.domain.usecase.ObserveDashboardUseCase
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import java.io.IOException
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset

private val TODAY: LocalDate = LocalDate.of(2026, 12, 6)

private class FixedTime : TimeProvider {
    override fun now(): Instant = TODAY.atTime(12, 0).toInstant(ZoneOffset.UTC)
    override fun zone(): ZoneId = ZoneOffset.UTC
}

private class RecordingRequester : SyncRequester {
    val requests = mutableListOf<String>()
    override fun requestSync(businessId: String) { requests += businessId }
}

/** In-memory stand-in for Firestore with switchable failures. */
private class FakeRemote : RemoteSyncDataSource {
    val docs = linkedMapOf<String, Map<String, Any?>>()
    var failure: Exception? = null
    var role: Role? = Role.OWNER
    var remoteEntries = mutableListOf<JournalEntryDto>()
    var createCalls = 0

    override suspend fun createIfAbsent(businessId: String, collection: String, documentId: String, data: Map<String, Any?>): Boolean {
        createCalls++
        failure?.let { throw it }
        val key = "$businessId/$collection/$documentId"
        if (key in docs) return false
        docs[key] = data
        return true
    }

    override suspend fun pullJournal(businessId: String, after: RemoteCursor?, onlyCreatedBy: String?, limit: Int): PulledPage {
        val start = after?.let { a -> remoteEntries.indexOfFirst { it.id == a.documentId } + 1 } ?: 0
        val page = remoteEntries.drop(start).filter { onlyCreatedBy == null || it.createdBy == onlyCreatedBy }.take(limit)
        val last = page.lastOrNull()?.let { RemoteCursor(1, 0, it.id) }
        return PulledPage(page, last, page.size)
    }

    override suspend fun memberRole(businessId: String, uid: String): Role? = role
}

@RunWith(AndroidJUnit4::class)
@Config(sdk = [34])
class LedgerAndSyncTest {

    private lateinit var db: AppDatabase
    private lateinit var repo: LedgerRepositoryImpl
    private lateinit var requester: RecordingRequester
    private lateinit var remote: FakeRemote
    private lateinit var engine: SyncEngine
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true; explicitNulls = false }
    private val time = FixedTime()
    private var seq = 0

    @Before fun setUp() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        db = Room.inMemoryDatabaseBuilder(context, AppDatabase::class.java).allowMainThreadQueries().build()
        requester = RecordingRequester()
        repo = LedgerRepositoryImpl(db.ledgerDao(), json, time, requester)
        remote = FakeRemote()
        engine = SyncEngine(remote, db.syncDao(), db.ledgerDao(), json, time)
    }

    @After fun tearDown() = db.close()

    private fun meta(id: String = "e${++seq}", date: LocalDate = TODAY, user: String = "owner") =
        EntryMeta(id, "b1", "main", date, user, time.now().toEpochMilli())

    private fun rs(r: Long) = Money.ofRupees(r)

    @Test fun `posting the same entry twice does not duplicate it (double tap or retry)`() = runTest {
        val entry = PostingRules.sale(meta("sale-1"), null, listOf(SaleItem.Owned(rs(7_000), rs(5_000))), payments = listOf(Payment(PaymentMethod.CASH, rs(7_000))))
        assertThat(repo.post(entry, "sale.create")).isInstanceOf(AppResult.Success::class.java)
        assertThat(repo.post(entry, "sale.create")).isInstanceOf(AppResult.Success::class.java)

        assertThat(db.syncDao().totalCount()).isEqualTo(2) // one journal op + one audit op, not four
        val nets = repo.observeNets("b1", null, TODAY, null).first()
        val cash = nets.first { it.account.code == "1000" }.net
        assertThat(cash).isEqualTo(rs(7_000))
        assertThat(requester.requests).contains("b1")
    }

    @Test fun `dashboard figures come from stored entries (TEST 1, 3, 4, 5 combined)`() = runTest {
        repo.post(PostingRules.openingBalances(meta(date = TODAY.minusDays(3)), mapOf(PaymentMethod.CASH to rs(50_000), PaymentMethod.BANK to rs(20_000))), "a")
        repo.post(PostingRules.purchase(meta(date = TODAY.minusDays(1)), "sup1", rs(25_000), payments = listOf(Payment(PaymentMethod.BANK, rs(15_000)))), "a")
        repo.post(PostingRules.sale(meta(), null, listOf(SaleItem.Owned(rs(7_000), rs(5_000))), payments = listOf(Payment(PaymentMethod.CASH, rs(7_000)))), "a")
        repo.post(PostingRules.sale(meta(), null, listOf(SaleItem.Consignment(rs(1_500), "ravi", rs(1_000))), payments = listOf(Payment(PaymentMethod.UPI, rs(1_500)))), "a")
        repo.post(PostingRules.consignmentPayout(meta(), "ravi", listOf(Payment(PaymentMethod.CASH, rs(600)))), "a")
        repo.post(PostingRules.sale(meta(), "cust1", listOf(SaleItem.Owned(rs(10_000), rs(8_000))), payments = listOf(Payment(PaymentMethod.CASH, rs(4_000)))), "a")
        repo.post(PostingRules.expense(meta(), "rent", rs(5_000), PaymentMethod.CASH), "a")

        val d = ObserveDashboardUseCase(repo, time)("b1", DashboardPeriod.MONTH, restrictToUser = null).first()

        // Today
        assertThat(d.todayActivity.salesValue).isEqualTo(rs(7_000 + 1_500 + 10_000))     // invoice value
        assertThat(d.todayPnl.revenue).isEqualTo(rs(7_000 + 500 + 10_000))                // consignment: margin only
        assertThat(d.todayPnl.costOfGoodsSold).isEqualTo(rs(5_000 + 8_000))
        assertThat(d.todayPnl.grossProfit).isEqualTo(rs(2_000 + 500 + 2_000))
        assertThat(d.todayPnl.netProfit).isEqualTo(rs(4_500 - 5_000))
        assertThat(d.todayActivity.cashReceived).isEqualTo(rs(7_000 + 1_500 + 4_000))     // credit part excluded
        assertThat(d.todayActivity.expenses).isEqualTo(rs(5_000))
        assertThat(d.todayActivity.purchasesValue).isEqualTo(Money.ZERO)
        // Month
        assertThat(d.periodActivity.purchasesValue).isEqualTo(rs(25_000))
        // Balances as of today
        assertThat(d.position.cash).isEqualTo(rs(50_000 + 7_000 - 600 + 4_000 - 5_000))
        assertThat(d.position.bank).isEqualTo(rs(20_000 - 15_000))
        assertThat(d.position.upi).isEqualTo(rs(1_500))
        assertThat(d.position.receivables).isEqualTo(rs(6_000))
        assertThat(d.position.payables).isEqualTo(rs(10_000))
        assertThat(d.position.ownerPayable).isEqualTo(rs(400))
        assertThat(d.position.inventoryValue).isEqualTo(rs(25_000 - 5_000 - 8_000))
        assertThat(d.hasOpeningBalance).isTrue()
        assertThat(d.trend).hasSize(31)
        assertThat(d.recent.first().amount).isAnyOf(rs(5_000), rs(10_000), rs(600), rs(1_500), rs(7_000))
    }

    @Test fun `reversed entry is excluded from activity totals and nets to zero`() = runTest {
        val sale = PostingRules.sale(meta(), null, listOf(SaleItem.Owned(rs(2_000), rs(1_000))), payments = listOf(Payment(PaymentMethod.CASH, rs(2_000))))
        repo.post(sale, "sale.create")
        repo.post(PostingRules.reversal(meta(), sale), "sale.cancel")
        val d = ObserveDashboardUseCase(repo, time)("b1", DashboardPeriod.TODAY, null).first()
        assertThat(d.todayActivity.salesValue).isEqualTo(Money.ZERO)
        assertThat(d.todayActivity.cashReceived).isEqualTo(Money.ZERO)
        assertThat(d.todayPnl.revenue).isEqualTo(Money.ZERO)
        assertThat(d.position.cash).isEqualTo(Money.ZERO)
        assertThat(d.recent.first { it.id == sale.id }.isReversed).isTrue()
    }

    @Test fun `staff see only their own entries`() = runTest {
        repo.post(PostingRules.sale(meta(user = "owner"), null, listOf(SaleItem.Owned(rs(5_000), rs(1))), payments = listOf(Payment(PaymentMethod.CASH, rs(5_000)))), "a")
        repo.post(PostingRules.sale(meta(user = "staff1"), null, listOf(SaleItem.Owned(rs(800), rs(1))), payments = listOf(Payment(PaymentMethod.CASH, rs(800)))), "a")
        val d = ObserveDashboardUseCase(repo, time)("b1", DashboardPeriod.TODAY, restrictToUser = "staff1").first()
        assertThat(d.todayActivity.salesValue).isEqualTo(rs(800))
        assertThat(d.recent).hasSize(1)
    }

    @Test fun `entries from another business are never mixed in`() = runTest {
        repo.post(PostingRules.expense(meta().copy(businessId = "other"), "rent", rs(9_999), PaymentMethod.CASH), "a")
        val d = ObserveDashboardUseCase(repo, time)("b1", DashboardPeriod.TODAY, null).first()
        assertThat(d.todayActivity.expenses).isEqualTo(Money.ZERO)
        assertThat(d.recent).isEmpty()
    }

    // ---- Sync ------------------------------------------------------------------------------

    @Test fun `push uploads outbox, marks entry synced and empties queue`() = runTest {
        val e = PostingRules.expense(meta("exp-1"), "rent", rs(100), PaymentMethod.CASH)
        repo.post(e, "expense.create")
        val outcome = engine.run("b1", "owner")
        assertThat(outcome).isEqualTo(SyncOutcome.Success)
        assertThat(db.syncDao().totalCount()).isEqualTo(0)
        assertThat(remote.docs.keys).contains("b1/${FirestorePaths.JOURNAL_ENTRIES}/exp-1")
        val doc = remote.docs["b1/${FirestorePaths.JOURNAL_ENTRIES}/exp-1"]!!
        assertThat(doc["totalDebitPaise"]).isEqualTo(doc["totalCreditPaise"])
        assertThat(doc["createdBy"]).isEqualTo("owner")
    }

    @Test fun `network failure keeps operations queued for retry, nothing lost`() = runTest {
        repo.post(PostingRules.expense(meta(), "rent", rs(100), PaymentMethod.CASH), "a")
        remote.failure = IOException("offline")
        assertThat(engine.run("b1", "owner")).isInstanceOf(SyncOutcome.Retry::class.java)
        assertThat(db.syncDao().totalCount()).isEqualTo(2)
        assertThat(db.syncDao().nextBatch("b1", 10).first().status).isEqualTo(SyncOpStatus.FAILED_RETRYABLE)

        remote.failure = null
        assertThat(engine.run("b1", "owner")).isEqualTo(SyncOutcome.Success)
        assertThat(db.syncDao().totalCount()).isEqualTo(0)
    }

    @Test fun `retry after an upload that actually succeeded does not duplicate the document`() = runTest {
        val e = PostingRules.expense(meta("exp-dup"), "rent", rs(100), PaymentMethod.CASH)
        repo.post(e, "a")
        // Simulate: first upload reached the server but the app died before deleting the op.
        remote.createIfAbsent("b1", FirestorePaths.JOURNAL_ENTRIES, "exp-dup", mapOf("id" to "exp-dup"))
        engine.run("b1", "owner")
        assertThat(remote.docs.keys.count { it.endsWith("/exp-dup") }).isEqualTo(1)
        assertThat(db.syncDao().totalCount()).isEqualTo(0)
    }

    @Test fun `permission denied is parked as permanent failure and can be retried manually`() = runTest {
        repo.post(PostingRules.expense(meta(), "rent", rs(100), PaymentMethod.CASH), "a")
        remote.failure = FirebaseFirestoreException("denied", FirebaseFirestoreException.Code.PERMISSION_DENIED)
        assertThat(engine.run("b1", "owner")).isEqualTo(SyncOutcome.Success) // nothing transient to retry
        assertThat(db.syncDao().observeFailedCount().first()).isEqualTo(2)
        assertThat(db.syncDao().nextBatch("b1", 10)).isEmpty()

        remote.failure = null
        db.syncDao().resetPermanentFailures()
        engine.run("b1", "owner")
        assertThat(db.syncDao().totalCount()).isEqualTo(0)
    }

    @Test fun `pull imports other devices' balanced entries once and rejects corrupt ones`() = runTest {
        val good = JournalEntryDto.from(PostingRules.expense(meta("remote-1", user = "u2"), "rent", rs(300), PaymentMethod.CASH))
        val corrupt = good.copy(id = "remote-bad", totalDebitPaise = 1, lines = good.lines.map { it.copy(d = if (it.d > 0) 1 else 0) })
        val foreign = good.copy(id = "remote-foreign", businessId = "other")
        remote.remoteEntries = mutableListOf(good, corrupt, foreign)

        engine.run("b1", "owner")
        engine.run("b1", "owner") // second pull must not duplicate

        val d = ObserveDashboardUseCase(repo, time)("b1", DashboardPeriod.TODAY, null).first()
        assertThat(d.todayActivity.expenses).isEqualTo(rs(300))
        assertThat(d.recent.map { it.id }).containsExactly("remote-1")
    }

    @Test fun `queued operations survive an app restart`() = runTest {
        val context = ApplicationProvider.getApplicationContext<Context>()
        context.deleteDatabase("restart-test.db")
        val first = Room.databaseBuilder(context, AppDatabase::class.java, "restart-test.db").allowMainThreadQueries().build()
        LedgerRepositoryImpl(first.ledgerDao(), json, time, requester)
            .post(PostingRules.expense(meta("persist-1"), "rent", rs(100), PaymentMethod.CASH), "a")
        first.close() // app killed

        val reopened = Room.databaseBuilder(context, AppDatabase::class.java, "restart-test.db").allowMainThreadQueries().build()
        assertThat(reopened.syncDao().totalCount()).isEqualTo(2)
        val outcome = SyncEngine(remote, reopened.syncDao(), reopened.ledgerDao(), json, time).run("b1", "owner")
        assertThat(outcome).isEqualTo(SyncOutcome.Success)
        assertThat(reopened.syncDao().totalCount()).isEqualTo(0)
        reopened.close()
        context.deleteDatabase("restart-test.db")
    }
}
