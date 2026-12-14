package com.forstkr.bulletlog.widget.data

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.core.content.FileProvider
import com.forstkr.bulletlog.widget.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

data class UpdateInfo(
    val versionCode: Int,
    val versionName: String,
    val apkUrl: String,
)

object AppUpdater {

    fun parseUpdateJson(rawJson: String): UpdateInfo? {
        return try {
            val obj = JSONObject(rawJson)
            val versionCode = obj.optInt("versionCode", -1)
            val versionName = obj.optString("versionName", "").trim()
            val apkUrl = obj.optString("apkUrl", "").trim()
            if (versionCode <= 0 || versionName.isEmpty() || !apkUrl.startsWith("https://")) {
                null
            } else {
                UpdateInfo(
                    versionCode = versionCode,
                    versionName = versionName,
                    apkUrl = apkUrl,
                )
            }
        } catch (_: Exception) {
            null
        }
    }

    fun isUpdateAvailable(currentVersionCode: Int, remote: UpdateInfo): Boolean {
        return remote.versionCode > currentVersionCode
    }

    suspend fun checkForUpdate(): UpdateInfo? {
        val manifestUrl = BuildConfig.UPDATE_MANIFEST_URL.trim()
        if (manifestUrl.isEmpty()) return null

        return withContext(Dispatchers.IO) {
            try {
                val raw = fetchTextWithRedirects(manifestUrl) ?: return@withContext null
                val parsed = parseUpdateJson(raw) ?: return@withContext null
                if (isUpdateAvailable(BuildConfig.VERSION_CODE, parsed)) parsed else null
            } catch (_: Exception) {
                null
            }
        }
    }

    suspend fun downloadApk(
        context: Context,
        update: UpdateInfo,
        onProgress: (Int) -> Unit,
    ): File = withContext(Dispatchers.IO) {
        val updatesDir = File(context.applicationContext.cacheDir, "updates").apply {
            mkdirs()
        }
        val targetFile = File(updatesDir, "BulletlogWidget-${update.versionCode}.apk")
        val tempFile = File(updatesDir, "BulletlogWidget-${update.versionCode}.apk.tmp")

        // Clean older cached APKs
        updatesDir.listFiles()?.forEach { file ->
            if (file.name != targetFile.name && file.name != tempFile.name) {
                file.delete()
            }
        }

        val conn = openGetConnectionFollowingRedirects(update.apkUrl)
            ?: throw IllegalStateException("APK 다운로드 서버에 연결할 수 없습니다.")

        try {
            val totalBytes = conn.contentLengthLong
            var downloadedBytes = 0L
            var lastReportedPct = -1

            conn.inputStream.use { input ->
                FileOutputStream(tempFile).use { output ->
                    val buffer = ByteArray(16 * 1024)
                    while (true) {
                        val read = input.read(buffer)
                        if (read == -1) break
                        output.write(buffer, 0, read)
                        downloadedBytes += read
                        if (totalBytes > 0L) {
                            val pct = ((downloadedBytes * 100L) / totalBytes).toInt().coerceIn(0, 100)
                            if (pct != lastReportedPct) {
                                lastReportedPct = pct
                                onProgress(pct)
                            }
                        }
                    }
                    output.flush()
                }
            }

            if (targetFile.exists()) {
                targetFile.delete()
            }
            if (!tempFile.renameTo(targetFile)) {
                tempFile.copyTo(targetFile, overwrite = true)
                tempFile.delete()
            }
            onProgress(100)
            targetFile
        } catch (err: Exception) {
            tempFile.delete()
            throw err
        } finally {
            conn.disconnect()
        }
    }

    fun getCachedApkIfExists(context: Context, versionCode: Int): File? {
        val file = File(File(context.applicationContext.cacheDir, "updates"), "BulletlogWidget-$versionCode.apk")
        return if (file.exists() && file.length() > 0L) file else null
    }

    /**
     * Opens the system APK installer. If "Install unknown apps" permission is not
     * yet granted for this app, opens the permission settings screen and returns false.
     */
    fun launchInstaller(activity: Activity, apkFile: File): Boolean {
        if (!activity.packageManager.canRequestPackageInstalls()) {
            val settingsIntent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${activity.packageName}"),
            )
            activity.startActivity(settingsIntent)
            return false
        }

        val contentUri = FileProvider.getUriForFile(
            activity,
            "${activity.packageName}.fileprovider",
            apkFile,
        )
        val installIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(contentUri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        activity.startActivity(installIntent)
        return true
    }

    private fun fetchTextWithRedirects(urlString: String): String? {
        val conn = openGetConnectionFollowingRedirects(urlString) ?: return null
        return try {
            conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    private fun openGetConnectionFollowingRedirects(
        startUrl: String,
        maxHops: Int = 6,
    ): HttpURLConnection? {
        var currentUrl = startUrl
        repeat(maxHops) {
            val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                instanceFollowRedirects = false
                connectTimeout = 10_000
                readTimeout = 30_000
                setRequestProperty("Accept", "*/*")
                setRequestProperty("Cache-Control", "no-cache")
            }
            val code = conn.responseCode
            if (code in 301..303 || code == 307 || code == 308) {
                val location = conn.getHeaderField("Location")
                conn.disconnect()
                if (location.isNullOrBlank()) return null
                currentUrl = URL(URL(currentUrl), location).toString()
            } else if (code in 200..299) {
                return conn
            } else {
                conn.disconnect()
                return null
            }
        }
        return null
    }
}
