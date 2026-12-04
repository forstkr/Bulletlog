package com.forstkr.bulletlog.widget

import android.app.Application
import com.forstkr.bulletlog.widget.data.BulletlogFirebase
import com.forstkr.bulletlog.widget.worker.WidgetSyncWorker

class BulletlogApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        BulletlogFirebase.ensureInitialized(this)
        val user = BulletlogFirebase.auth(this)?.currentUser
        if (user != null && BulletlogFirebase.isEmailAllowed(user.email)) {
            WidgetSyncWorker.schedulePeriodic(this)
        }
    }
}
