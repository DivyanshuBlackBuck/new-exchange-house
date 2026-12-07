package com.newexchangehouse.core.utils

import java.security.SecureRandom
import java.util.UUID

/**
 * IDs are generated on the device so that records created offline already have their final ID.
 * The same ID is used in Room and as the Firestore document ID, which makes sync writes idempotent:
 * retrying a write targets the same document instead of creating a duplicate.
 */
object IdGenerator {
    private val random = SecureRandom()
    // Crockford-like alphabet without ambiguous characters (0/O, 1/I/L).
    private const val INVITE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"

    fun newId(): String = UUID.randomUUID().toString()

    /** 10 chars from a 31-symbol alphabet ≈ 49 bits of entropy; codes also expire. */
    fun newInviteCode(length: Int = 10): String =
        buildString(length) { repeat(length) { append(INVITE_ALPHABET[random.nextInt(INVITE_ALPHABET.length)]) } }
}
