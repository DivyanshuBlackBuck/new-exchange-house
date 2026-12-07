package com.newexchangehouse.data.repository

import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseUser
import com.google.firebase.auth.userProfileChangeRequest
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.SetOptions
import com.newexchangehouse.core.common.AppError
import com.newexchangehouse.core.common.AppResult
import com.newexchangehouse.core.constants.FirestorePaths
import com.newexchangehouse.data.remote.toAppError
import com.newexchangehouse.domain.model.AuthUser
import com.newexchangehouse.domain.repository.AuthRepository
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.tasks.await
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class AuthRepositoryImpl @Inject constructor(
    private val auth: FirebaseAuth,
    private val firestore: FirebaseFirestore,
) : AuthRepository {

    override val authState: Flow<AuthUser?> = callbackFlow {
        val listener = FirebaseAuth.AuthStateListener { trySend(it.currentUser?.toAuthUser()) }
        auth.addAuthStateListener(listener)
        awaitClose { auth.removeAuthStateListener(listener) }
    }.distinctUntilChanged()

    override fun currentUser(): AuthUser? = auth.currentUser?.toAuthUser()

    override suspend fun signIn(email: String, password: String): AppResult<AuthUser> = try {
        val user = auth.signInWithEmailAndPassword(email, password).await().user
            ?: return AppResult.Failure(AppError.InvalidCredentials)
        AppResult.Success(user.toAuthUser())
    } catch (e: Exception) {
        AppResult.Failure(e.toAppError())
    }

    override suspend fun register(name: String, email: String, password: String): AppResult<AuthUser> = try {
        val user = auth.createUserWithEmailAndPassword(email, password).await().user
            ?: return AppResult.Failure(AppError.Unknown("no user"))
        user.updateProfile(userProfileChangeRequest { displayName = name }).await()
        firestore.collection(FirestorePaths.USERS).document(user.uid).set(
            mapOf(
                "uid" to user.uid,
                "email" to email,
                "displayName" to name,
                "activeBusinessId" to null,
                "createdAt" to FieldValue.serverTimestamp(),
            ),
            SetOptions.merge(),
        ).await()
        // Verification email is best-effort; registration must not fail if it can't be sent now.
        runCatching { user.sendEmailVerification().await() }
        AppResult.Success(user.toAuthUser().copy(displayName = name))
    } catch (e: Exception) {
        AppResult.Failure(e.toAppError())
    }

    override suspend fun sendPasswordReset(email: String): AppResult<Unit> = try {
        auth.sendPasswordResetEmail(email).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        // Don't reveal whether an account exists for this email.
        val err = e.toAppError()
        if (err == AppError.UserNotFound) AppResult.Success(Unit) else AppResult.Failure(err)
    }

    override suspend fun updateDisplayName(name: String): AppResult<Unit> = try {
        val user = auth.currentUser ?: return AppResult.Failure(AppError.NotSignedIn)
        user.updateProfile(userProfileChangeRequest { displayName = name }).await()
        firestore.collection(FirestorePaths.USERS).document(user.uid)
            .set(mapOf("displayName" to name), SetOptions.merge()).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Failure(e.toAppError())
    }

    override suspend fun signOut() {
        auth.signOut()
    }

    private fun FirebaseUser.toAuthUser() = AuthUser(
        uid = uid,
        email = email.orEmpty(),
        displayName = displayName,
        emailVerified = isEmailVerified,
    )
}
