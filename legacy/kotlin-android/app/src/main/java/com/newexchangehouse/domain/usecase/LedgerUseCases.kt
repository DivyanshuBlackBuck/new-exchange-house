package com.newexchangehouse.domain.usecase

import com.newexchangehouse.core.common.AppError
import com.newexchangehouse.core.common.AppResult
import com.newexchangehouse.core.common.TimeProvider
import com.newexchangehouse.core.common.ValidationReason
import com.newexchangehouse.core.security.Permission
import com.newexchangehouse.core.security.RolePermissions.can
import com.newexchangehouse.core.utils.Money
import com.newexchangehouse.domain.accounting.EntryMeta
import com.newexchangehouse.domain.accounting.PaymentMethod
import com.newexchangehouse.domain.accounting.PostingException
import com.newexchangehouse.domain.accounting.PostingRules
import com.newexchangehouse.domain.model.Session
import com.newexchangehouse.domain.repository.LedgerRepository
import java.time.LocalDate
import javax.inject.Inject

/**
 * Records the opening Cash / Bank / UPI balances when the business starts using the app.
 * [operationId] must be created once per form submission (not per tap) so a double tap or a
 * retry re-posts the same entry id, which the ledger ignores instead of duplicating.
 */
class PostOpeningBalancesUseCase @Inject constructor(
    private val ledger: LedgerRepository,
    private val time: TimeProvider,
) {
    suspend operator fun invoke(
        session: Session,
        operationId: String,
        date: LocalDate,
        balances: Map<PaymentMethod, Money>,
    ): AppResult<Unit> {
        val role = session.role ?: return AppResult.Failure(AppError.PermissionDenied)
        val businessId = session.businessId ?: return AppResult.Failure(AppError.NoBusiness)
        if (!role.can(Permission.MANAGE_OPENING_BALANCES)) return AppResult.Failure(AppError.PermissionDenied)
        if (date.isAfter(time.today())) {
            return AppResult.Failure(AppError.Validation("date", ValidationReason.INVALID_FORMAT))
        }
        val entry = try {
            PostingRules.openingBalances(
                EntryMeta(
                    id = operationId,
                    businessId = businessId,
                    branchId = session.branchId,
                    date = date,
                    createdBy = session.user.uid,
                    createdAtMillis = time.now().toEpochMilli(),
                    narration = "Opening balance",
                ),
                balances,
            )
        } catch (e: PostingException) {
            return AppResult.Failure(AppError.Validation("amount", ValidationReason.REQUIRED))
        }
        return ledger.post(entry, auditAction = "opening_balance.create")
    }
}
