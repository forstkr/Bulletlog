package com.forstkr.bulletlog.widget

import com.forstkr.bulletlog.widget.widget.WIDGET_CHROME_HEIGHT_DP
import com.forstkr.bulletlog.widget.widget.computeWidgetLayoutMetrics
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetLayoutMetricsTest {

    @Test
    fun fitsExactlySixRowsAcrossTypicalWidgetHeights() {
        val heights = listOf(235f, 260f, 280f, 320f, 360f)
        for (height in heights) {
            val metrics = computeWidgetLayoutMetrics(height)
            val available = height - WIDGET_CHROME_HEIGHT_DP
            assertTrue(
                "6 rows (${metrics.rowHeightDp * 6}) must fit inside available $available dp for widget height $height dp",
                metrics.rowHeightDp * 6 <= available,
            )
            assertTrue(
                "7th row should not fit cleanly inside $available dp for widget height $height dp",
                metrics.rowHeightDp * 7 > available,
            )
            assertTrue("Font size should be at least 15sp", metrics.itemFontSizeSp >= 15f)
        }
    }

    @Test
    fun usesSafeFallbackForMissingOrTinyWidgetHeight() {
        val fallback = computeWidgetLayoutMetrics(0f)
        assertEquals(33, fallback.rowHeightDp)
        assertEquals(16f, fallback.itemFontSizeSp, 0.01f)

        val compact = computeWidgetLayoutMetrics(160f)
        assertEquals(28, compact.rowHeightDp)
        assertEquals(15f, compact.itemFontSizeSp, 0.01f)
    }
}
