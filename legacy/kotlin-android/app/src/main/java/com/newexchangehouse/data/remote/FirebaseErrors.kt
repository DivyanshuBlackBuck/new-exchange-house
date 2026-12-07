package com.newexchangehouse.data.remote

import com.google.firebase.FirebaseNetworkException
import com.google.firebase.FirebaseTooManyRequestsException
import com.google.firebase.auth.FirebaseAuthInvalidCredentialsException
import com.google.firebase.auth.FirebaseAuthInvalidUserException
import com.google.firebase.auth.FirebaseAuthUserCollisionException
import com.google.firebase.auth.FirebaseAuthWeakPasswordException
import com.google.firebase.firestore.FirebaseFirestoreException
import com.newexchangehouse.core.common.AppError

/** Maps Firebase exceptions to app errors (which the UI shows as translated messages). */
fun Throwable.toAppError(): AppError = when (this) {
    is FirebaseNetworkException -> AppError.Network
    is FirebaseTooManyRequestsException -> AppError.TooManyRequests
    is FirebaseAuthWeakPasswordException -> AppError.WeakPassword
    is FirebaseAuthUserCollisionException -> AppError.EmailAlreadyInUse
    is FirebaseAuthInvalidUserException -> AppError.UserNotFound
    is FirebaseAuthInvalidCredentialsException -> AppError.InvalidCredentials
    is FirebaseFirestoreException -> when (code) {
        FirebaseFirestoreException.Code.PERMISSION_DENIED -> AppError.PermissionDenied
        FirebaseFirestoreException.Code.UNAVAILABLE,
        FirebaseFirestoreException.Code.DEADLINE_EXCEEDED -> AppError.Network
        FirebaseFirestoreException.Code.NOT_FOUND -> AppError.InviteInvalid
        else -> AppError.Unknown(code.name)
    }
    is AppErrorException -> error
    else -> AppError.Unknown(this::class.simpleName)
}

/** Lets repository code abort a Firestore transaction with a specific [AppError]. */
class AppErrorException(val error: AppError) : RuntimeException(error.toString())

/** True for errors that will not fix themselves by retrying (bad data / not allowed). */
fun Throwable.isPermanentSyncFailure(): Boolean = this is FirebaseFirestoreException && code in setOf(
    FirebaseFirestoreException.Code.PERMISSION_DENIED,
    FirebaseFirestoreException.Code.INVALID_ARGUMENT,
    FirebaseFirestoreException.Code.FAILED_PRECONDITION,
    FirebaseFirestoreException.Code.UNAUTHENTICATED,
)
