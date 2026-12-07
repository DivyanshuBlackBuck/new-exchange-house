package com.newexchangehouse.data.remote

import android.util.Log
import com.google.firebase.firestore.DocumentReference
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.Query
import com.google.firebase.firestore.QuerySnapshot
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow

private const val TAG = "FirestoreFlows"

/**
 * Live document as a Flow. Errors (e.g. permission revoked because the user was removed from the
 * business) emit null instead of crashing, so the UI can fall back to the "no business" state.
 * The listener is removed when the collector stops, so no listener outlives its screen.
 */
fun DocumentReference.snapshotFlow(): Flow<DocumentSnapshot?> = callbackFlow {
    val registration = addSnapshotListener { snapshot, error ->
        if (error != null) {
            Log.w(TAG, "Listener error on $path: ${error.code}")
            trySend(null)
        } else {
            trySend(snapshot)
        }
    }
    awaitClose { registration.remove() }
}

fun Query.snapshotFlow(): Flow<QuerySnapshot?> = callbackFlow {
    val registration = addSnapshotListener { snapshot, error ->
        if (error != null) {
            Log.w(TAG, "Query listener error: ${error.code}")
            trySend(null)
        } else {
            trySend(snapshot)
        }
    }
    awaitClose { registration.remove() }
}
