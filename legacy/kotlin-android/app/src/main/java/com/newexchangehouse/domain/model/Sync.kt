package com.newexchangehouse.domain.model

data class SyncStatus(
    val pendingCount: Int,
    val failedCount: Int,
    val lastSuccessMillis: Long?,
    val lastError: String?,
    val isRunning: Boolean,
)
