package com.forstkr.bulletlog.widget

import com.forstkr.bulletlog.widget.data.AppUpdater
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppUpdaterTest {

    @Test
    fun parsesValidManifestAndComparesVersionCodes() {
        val raw = """
            {
              "versionCode": 6,
              "versionName": "1.2.1",
              "apkUrl": "https://github.com/forstkr/Bulletlog/releases/download/widget-v1.2.1/BulletlogWidget.apk"
            }
        """.trimIndent()

        val parsed = AppUpdater.parseUpdateJson(raw)
        assertNotNull(parsed)
        assertEquals(6, parsed!!.versionCode)
        assertEquals("1.2.1", parsed.versionName)
        assertTrue(AppUpdater.isUpdateAvailable(5, parsed))
        assertFalse(AppUpdater.isUpdateAvailable(6, parsed))
        assertFalse(AppUpdater.isUpdateAvailable(7, parsed))
    }

    @Test
    fun rejectsMalformedOrInsecureManifest() {
        assertNull(AppUpdater.parseUpdateJson("{}"))
        assertNull(
            AppUpdater.parseUpdateJson(
                """{"versionCode": 6, "versionName": "1.2.1", "apkUrl": "http://insecure.example/app.apk"}"""
            )
        )
        assertNull(AppUpdater.parseUpdateJson("not json"))
    }
}
