package com.forstkr.bulletlog.widget.data

import android.content.Context
import com.forstkr.bulletlog.widget.BuildConfig
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore

object BulletlogFirebase {

    fun isConfigured(): Boolean {
        return BuildConfig.FIREBASE_API_KEY.isNotBlank() &&
            BuildConfig.FIREBASE_PROJECT_ID.isNotBlank() &&
            BuildConfig.FIREBASE_APP_ID.isNotBlank()
    }

    @Synchronized
    fun ensureInitialized(context: Context): FirebaseApp? {
        if (!isConfigured()) return null

        val appContext = context.applicationContext
        val existing = FirebaseApp.getApps(appContext)
        if (existing.isNotEmpty()) {
            return existing.first()
        }

        val builder = FirebaseOptions.Builder()
            .setApiKey(BuildConfig.FIREBASE_API_KEY)
            .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
            .setApplicationId(BuildConfig.FIREBASE_APP_ID)

        if (BuildConfig.FIREBASE_STORAGE_BUCKET.isNotBlank()) {
            builder.setStorageBucket(BuildConfig.FIREBASE_STORAGE_BUCKET)
        }
        if (BuildConfig.FIREBASE_MESSAGING_SENDER_ID.isNotBlank()) {
            builder.setGcmSenderId(BuildConfig.FIREBASE_MESSAGING_SENDER_ID)
        }

        return FirebaseApp.initializeApp(appContext, builder.build())
    }

    fun auth(context: Context): FirebaseAuth? {
        val app = ensureInitialized(context) ?: return null
        return FirebaseAuth.getInstance(app)
    }

    fun firestore(context: Context): FirebaseFirestore? {
        val app = ensureInitialized(context) ?: return null
        return FirebaseFirestore.getInstance(app)
    }

    fun isEmailAllowed(email: String?): Boolean {
        val allowed = BuildConfig.ALLOWED_EMAIL.trim().lowercase()
        if (allowed.isEmpty()) return true
        val candidate = email?.trim()?.lowercase() ?: return false
        return candidate == allowed
    }
}
