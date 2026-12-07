package com.newexchangehouse.core.validation

import com.newexchangehouse.core.common.ValidationReason

/** Pure input validation. Returns null when valid, otherwise the reason (mapped to a localized message in UI). */
object Validators {
    private val EMAIL = Regex("^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}$")
    private val INDIAN_PHONE = Regex("^(\\+91[- ]?)?[6-9]\\d{9}$")
    private val GSTIN = Regex("^\\d{2}[A-Z]{5}\\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")
    const val MIN_PASSWORD = 8

    fun email(value: String): ValidationReason? = when {
        value.isBlank() -> ValidationReason.REQUIRED
        !EMAIL.matches(value.trim()) -> ValidationReason.INVALID_FORMAT
        else -> null
    }

    fun password(value: String): ValidationReason? = when {
        value.isEmpty() -> ValidationReason.REQUIRED
        value.length < MIN_PASSWORD -> ValidationReason.TOO_SHORT
        value.none { it.isDigit() } || value.none { it.isLetter() } -> ValidationReason.INVALID_FORMAT
        else -> null
    }

    fun confirmPassword(password: String, confirm: String): ValidationReason? =
        if (password != confirm) ValidationReason.MISMATCH else null

    fun requiredText(value: String, maxLength: Int = 120): ValidationReason? = when {
        value.isBlank() -> ValidationReason.REQUIRED
        value.trim().length > maxLength -> ValidationReason.TOO_LONG
        else -> null
    }

    fun optionalText(value: String, maxLength: Int = 500): ValidationReason? =
        if (value.trim().length > maxLength) ValidationReason.TOO_LONG else null

    /** Optional Indian mobile number. Blank is allowed. */
    fun phone(value: String, required: Boolean = false): ValidationReason? = when {
        value.isBlank() -> if (required) ValidationReason.REQUIRED else null
        !INDIAN_PHONE.matches(value.replace(" ", "")) -> ValidationReason.INVALID_FORMAT
        else -> null
    }

    /** Optional GSTIN (15 chars). Structure check only; checksum is verified by the GST portal. */
    fun gstin(value: String): ValidationReason? = when {
        value.isBlank() -> null
        !GSTIN.matches(value.trim().uppercase()) -> ValidationReason.INVALID_FORMAT
        else -> null
    }

    fun inviteCode(value: String): ValidationReason? = when {
        value.isBlank() -> ValidationReason.REQUIRED
        !value.trim().uppercase().matches(Regex("^[2-9A-HJ-KM-NP-Z]{10}$")) -> ValidationReason.INVALID_FORMAT
        else -> null
    }
}
