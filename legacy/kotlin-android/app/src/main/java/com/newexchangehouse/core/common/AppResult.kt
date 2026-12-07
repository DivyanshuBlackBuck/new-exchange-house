package com.newexchangehouse.core.common

/**
 * Outcome of an operation that can fail in an expected way. UI maps [AppError] to a localized
 * string resource, so error text is translated and never leaks raw exception messages.
 */
sealed interface AppResult<out T> {
    data class Success<T>(val data: T) : AppResult<T>
    data class Failure(val error: AppError) : AppResult<Nothing>
}

sealed interface AppError {
    data object Network : AppError
    data object InvalidCredentials : AppError
    data object EmailAlreadyInUse : AppError
    data object WeakPassword : AppError
    data object UserNotFound : AppError
    data object TooManyRequests : AppError
    data object PermissionDenied : AppError
    data object NotSignedIn : AppError
    data object NoBusiness : AppError
    data object InviteInvalid : AppError
    data object InviteExpired : AppError
    data object AlreadyMember : AppError
    data object FirebaseNotConfigured : AppError
    data class Validation(val field: String, val reason: ValidationReason) : AppError
    data class Unknown(val message: String?) : AppError
}

enum class ValidationReason { REQUIRED, INVALID_FORMAT, TOO_SHORT, TOO_LONG, NEGATIVE, MISMATCH, UNBALANCED }

inline fun <T, R> AppResult<T>.map(transform: (T) -> R): AppResult<R> = when (this) {
    is AppResult.Success -> AppResult.Success(transform(data))
    is AppResult.Failure -> this
}
