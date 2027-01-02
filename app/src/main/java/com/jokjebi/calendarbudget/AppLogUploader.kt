package com.jokjebi.calendarbudget

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.util.Log
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

internal object AppLogUploader {
    private const val DEBOUNCE_SECONDS = 5L
    private const val MAX_RETRY_SECONDS = 300L
    private val executor = Executors.newSingleThreadScheduledExecutor()
    private var task: ScheduledFuture<*>? = null
    private var watching = false
    private var retry = 0L

    @Synchronized
    fun kick(context: Context, reconnect: Boolean = false) {
        val app = context.applicationContext
        if (!watching) {
            watching = runCatching {
                app.getSystemService(ConnectivityManager::class.java)?.registerDefaultNetworkCallback(
                    object : ConnectivityManager.NetworkCallback() {
                        override fun onAvailable(network: Network) = kick(app, reconnect = true)
                    },
                )
            }.isSuccess
        }
        if (task != null && !reconnect) return
        if (reconnect) {
            retry = 0L
            task?.cancel(false)
        }
        schedule(app, DEBOUNCE_SECONDS)
    }

    @Synchronized
    private fun schedule(context: Context, seconds: Long) {
        task = executor.schedule({
            synchronized(this) { task = null }
            drain(context)
        }, seconds, TimeUnit.SECONDS)
    }

    private fun drain(context: Context) {
        val result = runCatching { CloudSync(context).uploadLogs() }
        synchronized(this) {
            if (result.isFailure) {
                Log.w("Jokjebi.Logs", "Log upload deferred")
                retry = if (retry == 0L) 10L else (retry * 2).coerceAtMost(MAX_RETRY_SECONDS)
                task?.cancel(false)
                schedule(context, retry)
            } else {
                retry = 0L
                if (result.getOrThrow() && task == null) schedule(context, 0L)
            }
        }
    }
}
