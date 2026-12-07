package com.newexchangehouse.domain.usecase

import com.newexchangehouse.core.common.AppError
import com.newexchangehouse.core.common.AppResult
import com.newexchangehouse.core.security.Role
import com.newexchangehouse.core.validation.Validators
import com.newexchangehouse.domain.model.AuthUser
import com.newexchangehouse.domain.model.Business
import com.newexchangehouse.domain.model.Invite
import com.newexchangehouse.domain.model.Session
import com.newexchangehouse.domain.repository.AuthRepository
import com.newexchangehouse.domain.repository.BusinessRepository
import com.newexchangehouse.domain.repository.PreferencesRepository
import com.newexchangehouse.domain.repository.SyncRepository
import javax.inject.Inject

class SignInUseCase @Inject constructor(
    private val auth: AuthRepository,
    private val prefs: PreferencesRepository,
) {
    suspend operator fun invoke(email: String, password: String): AppResult<AuthUser> {
        Validators.email(email)?.let { return AppResult.Failure(AppError.Validation("email", it)) }
        if (password.isEmpty()) return AppResult.Failure(AppError.Validation("password", com.newexchangehouse.core.common.ValidationReason.REQUIRED))
        val result = auth.signIn(email.trim(), password)
        if (result is AppResult.Success) prefs.restoreFromCloud(result.data.uid)
        return result
    }
}

class RegisterUseCase @Inject constructor(private val auth: AuthRepository) {
    suspend operator fun invoke(name: String, email: String, password: String, confirm: String): AppResult<AuthUser> {
        Validators.requiredText(name, 80)?.let { return AppResult.Failure(AppError.Validation("name", it)) }
        Validators.email(email)?.let { return AppResult.Failure(AppError.Validation("email", it)) }
        Validators.password(password)?.let { return AppResult.Failure(AppError.Validation("password", it)) }
        Validators.confirmPassword(password, confirm)?.let { return AppResult.Failure(AppError.Validation("confirm", it)) }
        return auth.register(name.trim(), email.trim(), password)
    }
}

class ResetPasswordUseCase @Inject constructor(private val auth: AuthRepository) {
    suspend operator fun invoke(email: String): AppResult<Unit> {
        Validators.email(email)?.let { return AppResult.Failure(AppError.Validation("email", it)) }
        return auth.sendPasswordReset(email.trim())
    }
}

/** Signs out and wipes this user's cached business data from the device. */
class SignOutUseCase @Inject constructor(
    private val auth: AuthRepository,
    private val sync: SyncRepository,
) {
    suspend operator fun invoke() {
        sync.cancelAll()
        sync.clearLocalData()
        auth.signOut()
    }
}

class CreateBusinessUseCase @Inject constructor(private val repo: BusinessRepository) {
    suspend operator fun invoke(user: AuthUser, business: Business): AppResult<String> {
        Validators.requiredText(business.name, 80)?.let { return AppResult.Failure(AppError.Validation("name", it)) }
        Validators.phone(business.phone)?.let { return AppResult.Failure(AppError.Validation("phone", it)) }
        if (business.email.isNotBlank()) {
            Validators.email(business.email)?.let { return AppResult.Failure(AppError.Validation("email", it)) }
        }
        Validators.gstin(business.gstin)?.let { return AppResult.Failure(AppError.Validation("gstin", it)) }
        Validators.optionalText(business.address, 300)?.let { return AppResult.Failure(AppError.Validation("address", it)) }
        return repo.createBusiness(user, business.copy(
            name = business.name.trim(), phone = business.phone.trim(), email = business.email.trim(),
            gstin = business.gstin.trim().uppercase(), address = business.address.trim(),
        ))
    }
}

class JoinBusinessUseCase @Inject constructor(private val repo: BusinessRepository) {
    suspend operator fun invoke(user: AuthUser, code: String): AppResult<String> {
        Validators.inviteCode(code)?.let { return AppResult.Failure(AppError.Validation("code", it)) }
        return repo.joinWithInvite(user, code.trim().uppercase())
    }
}

class CreateInviteUseCase @Inject constructor(private val repo: BusinessRepository) {
    suspend operator fun invoke(session: Session, role: Role): AppResult<Invite> {
        val myRole = session.role ?: return AppResult.Failure(AppError.PermissionDenied)
        val business = session.business ?: return AppResult.Failure(AppError.NoBusiness)
        val allowed = when (myRole) {
            Role.OWNER -> role in Role.invitable
            Role.MANAGER -> role in Role.invitable && role != Role.MANAGER
            else -> false
        }
        if (!allowed) return AppResult.Failure(AppError.PermissionDenied)
        return repo.createInvite(business.id, business.name, role, session.user.uid)
    }
}
