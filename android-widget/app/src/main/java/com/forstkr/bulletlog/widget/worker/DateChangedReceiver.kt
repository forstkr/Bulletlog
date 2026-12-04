package com.forstkr.bulletlog.widget.worker

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class DateChangedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (
            action == Intent.ACTION_DATE_CHANGED ||
            action == Intent.ACTION_TIMEZONE_CHANGED ||
            action == Intent.ACTION_TIME_CHANGED ||
            action == Intent.ACTION_BOOT_COMPLETED
        ) {
            WidgetSyncWorker.schedulePeriodic(context)
            WidgetSyncWorker.enqueueImmediate(context)
        }
    }
}
