package com.forstkr.bulletlog.widget.data

import com.forstkr.bulletlog.widget.BuildConfig
import com.forstkr.bulletlog.widget.model.JournalEntry
import com.google.firebase.auth.FirebaseUser
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

data class CalendarCreateResult(
    val googleEventId: String,
    val googleUpdatedAt: String?,
)

object GoogleCalendarClient {

    fun isConfigured(): Boolean = BuildConfig.GCAL_SCRIPT_URL.trim().isNotEmpty()

    suspend fun createEvent(user: FirebaseUser, entry: JournalEntry): CalendarCreateResult? {
        val scriptUrl = BuildConfig.GCAL_SCRIPT_URL.trim()
        if (scriptUrl.isEmpty() || entry.type != "event") return null

        val idToken = try {
            user.getIdToken(false).await().token
        } catch (_: Exception) {
            null
        } ?: return null

        val bodyJson = JSONObject().apply {
            put("idToken", idToken)
            put("action", "create")
            put("title", entry.content)
            put("dateKey", entry.dateKey)
            put("eventTime", entry.eventTime ?: JSONObject.NULL)
        }.toString()

        return withContext(Dispatchers.IO) {
            try {
                val responseText = postWithRedirect(scriptUrl, bodyJson) ?: return@withContext null
                val data = JSONObject(responseText)
                if (!data.optBoolean("ok", false)) return@withContext null
                val eventId = data.optString("id", "").trim()
                if (eventId.isEmpty()) return@withContext null
                val updatedAt = data.optString("updatedAt", "").trim().ifEmpty { null }
                CalendarCreateResult(
                    googleEventId = eventId,
                    googleUpdatedAt = updatedAt,
                )
            } catch (_: Exception) {
                null
            }
        }
    }

    private fun postWithRedirect(urlString: String, jsonBody: String): String? {
        val conn = (URL(urlString).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            instanceFollowRedirects = false
            doOutput = true
            connectTimeout = 10_000
            readTimeout = 15_000
            setRequestProperty("Content-Type", "text/plain;charset=utf-8")
        }

        return try {
            conn.outputStream.use { os ->
                os.write(jsonBody.toByteArray(Charsets.UTF_8))
            }
            val code = conn.responseCode
            if (code in 301..303 || code == 307 || code == 308) {
                val location = conn.getHeaderField("Location") ?: return null
                conn.disconnect()
                fetchRedirectGet(location, maxHops = 4)
            } else if (code in 200..299) {
                conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            } else {
                null
            }
        } finally {
            conn.disconnect()
        }
    }

    private fun fetchRedirectGet(urlString: String, maxHops: Int): String? {
        var currentUrl = urlString
        repeat(maxHops) {
            val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                instanceFollowRedirects = false
                connectTimeout = 10_000
                readTimeout = 15_000
            }
            try {
                val code = conn.responseCode
                if (code in 301..303 || code == 307 || code == 308) {
                    val next = conn.getHeaderField("Location") ?: return null
                    currentUrl = next
                } else if (code in 200..299) {
                    return conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                } else {
                    return null
                }
            } finally {
                conn.disconnect()
            }
        }
        return null
    }
}
