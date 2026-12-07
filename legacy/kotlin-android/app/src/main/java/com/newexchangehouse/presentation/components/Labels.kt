package com.newexchangehouse.presentation.components

import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import com.newexchangehouse.R
import com.newexchangehouse.core.common.AppError
import com.newexchangehouse.core.common.ValidationReason
import com.newexchangehouse.core.security.Role
import com.newexchangehouse.domain.accounting.EntryType
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

/** Maps error types to translated UI text. Raw exception messages are never shown to users. */
@StringRes
fun AppError.messageRes(): Int = when (this) {
    AppError.Network -> R.string.error_network
    AppError.InvalidCredentials -> R.string.error_invalid_credentials
    AppError.EmailAlreadyInUse -> R.string.error_email_in_use
    AppError.WeakPassword -> R.string.error_weak_password
    AppError.UserNotFound -> R.string.error_user_not_found
    AppError.TooManyRequests -> R.string.error_too_many_requests
    AppError.PermissionDenied -> R.string.error_permission_denied
    AppError.NotSignedIn -> R.string.error_not_signed_in
    AppError.NoBusiness -> R.string.error_no_business
    AppError.InviteInvalid -> R.string.error_invite_invalid
    AppError.InviteExpired -> R.string.error_invite_expired
    AppError.AlreadyMember -> R.string.error_already_member
    AppError.FirebaseNotConfigured -> R.string.error_firebase_not_configured
    is AppError.Validation -> reason.messageRes()
    is AppError.Unknown -> R.string.error_unknown
}

@StringRes
fun ValidationReason.messageRes(): Int = when (this) {
    ValidationReason.REQUIRED -> R.string.error_required
    ValidationReason.INVALID_FORMAT -> R.string.error_invalid_format
    ValidationReason.TOO_SHORT -> R.string.error_too_short
    ValidationReason.TOO_LONG -> R.string.error_too_long
    ValidationReason.NEGATIVE -> R.string.error_negative
    ValidationReason.MISMATCH -> R.string.error_mismatch
    ValidationReason.UNBALANCED -> R.string.error_unbalanced
}

@Composable
fun validationMessage(reason: ValidationReason): String = stringResource(reason.messageRes())

@StringRes
fun Role.labelRes(): Int = when (this) {
    Role.OWNER -> R.string.role_owner
    Role.MANAGER -> R.string.role_manager
    Role.SALES_STAFF -> R.string.role_sales
    Role.INVENTORY_STAFF -> R.string.role_inventory
    Role.ACCOUNTANT -> R.string.role_accountant
}

@StringRes
fun EntryType.labelRes(): Int = when (this) {
    EntryType.OPENING_BALANCE -> R.string.entry_opening_balance
    EntryType.CAPITAL -> R.string.entry_capital
    EntryType.DRAWINGS -> R.string.entry_drawings
    EntryType.PURCHASE -> R.string.entry_purchase
    EntryType.PURCHASE_RETURN -> R.string.entry_purchase_return
    EntryType.SUPPLIER_PAYMENT -> R.string.entry_supplier_payment
    EntryType.SECOND_HAND_PURCHASE -> R.string.entry_second_hand_purchase
    EntryType.SALE -> R.string.entry_sale
    EntryType.SALE_RETURN -> R.string.entry_sale_return
    EntryType.CUSTOMER_RECEIPT -> R.string.entry_customer_receipt
    EntryType.REFUND -> R.string.entry_refund
    EntryType.CONSIGNMENT_PAYOUT -> R.string.entry_consignment_payout
    EntryType.EXPENSE -> R.string.entry_expense
    EntryType.TRANSFER -> R.string.entry_transfer
    EntryType.STOCK_ADJUSTMENT -> R.string.entry_stock_adjustment
    EntryType.REVERSAL -> R.string.entry_reversal
}

/** Dates are formatted with the current UI locale (Hindi month names in Hindi, etc.). */
fun LocalDate.display(locale: Locale = Locale.getDefault()): String =
    format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(locale))
