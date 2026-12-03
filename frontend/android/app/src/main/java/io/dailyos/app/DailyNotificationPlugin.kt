package io.dailyos.app

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.result.ActivityResult
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.getcapacitor.*
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.Permission
import org.json.JSONArray

@CapacitorPlugin(name = "DailyNotification", permissions = [Permission(alias = "notifications", strings = [Manifest.permission.POST_NOTIFICATIONS])])
class DailyNotificationPlugin : Plugin() {
    @PluginMethod
    fun getKeepAliveStatus(call: PluginCall) {
        val powerManager = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        call.resolve(JSObject()
            .put("notifications", notificationsEnabled())
            .put("exactAlarm", canScheduleExactAlarms())
            .put("batteryOptimizationIgnored", powerManager.isIgnoringBatteryOptimizations(context.packageName))
            .put("manufacturer", Build.MANUFACTURER))
    }

    @PluginMethod
    fun requestNotificationPermission(call: PluginCall) {
        val mainActivity = activity as MainActivity
        mainActivity.runOnUiThread {
            if (notificationsEnabled()) {
                call.resolve(JSObject().put("granted", true))
                return@runOnUiThread
            }

            if (Build.VERSION.SDK_INT >= 33 &&
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED &&
                getPermissionState("notifications") != PermissionState.DENIED &&
                !mainActivity.notificationPermissionPermanentlyDenied()
            ) {
                mainActivity.requestRuntimeNotificationPermission {
                    call.resolve(JSObject().put("granted", notificationsEnabled()))
                }
                return@runOnUiThread
            }

            val settings = if (Build.VERSION.SDK_INT >= 26) {
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
            } else {
                appDetailsIntent()
            }
            val opened = tryOpenSettings {
                startActivityForResult(call, settings, "notificationSettingsResult")
            } || (Build.VERSION.SDK_INT >= 26 && tryOpenSettings {
                startActivityForResult(call, appDetailsIntent(), "notificationSettingsResult")
            })
            if (!opened) {
                call.resolve(JSObject().put("granted", notificationsEnabled()))
            }
        }
    }

    @ActivityCallback
    private fun notificationSettingsResult(call: PluginCall?, result: ActivityResult) {
        call?.resolve(JSObject().put("granted", notificationsEnabled()))
    }

    @PluginMethod
    fun requestIgnoreBatteryOptimizations(call: PluginCall) {
        val opened = openSettings(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, packageUri())) ||
            openSettings(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        call.resolve(JSObject().put("opened", opened))
    }

    @PluginMethod
    fun requestExactAlarmPermission(call: PluginCall) {
        if (canScheduleExactAlarms()) {
            call.resolve(JSObject().put("granted", true))
            return
        }
        activity.runOnUiThread {
            val opened = tryOpenSettings {
                startActivityForResult(call, exactAlarmIntent(), "exactAlarmPermissionResult")
            }
            if (!opened) {
                call.resolve(JSObject().put("granted", canScheduleExactAlarms()))
            }
        }
    }

    @PluginMethod
    fun openExactAlarmSettings(call: PluginCall) {
        if (Build.VERSION.SDK_INT < 31) {
            call.resolve(JSObject().put("available", true))
            return
        }
        if (openSettings(exactAlarmIntent())) {
            call.resolve(JSObject().put("opened", true))
        } else {
            call.reject("Exact alarm settings could not be opened")
        }
    }

    @ActivityCallback
    private fun exactAlarmPermissionResult(call: PluginCall?, result: ActivityResult) {
        call?.resolve(JSObject().put("granted", canScheduleExactAlarms()))
    }

    @PluginMethod
    fun openAutoStartSettings(call: PluginCall) {
        val component = when (Build.MANUFACTURER.lowercase()) {
            "xiaomi", "redmi" -> "com.miui.securitycenter/.permcenter.autostart.AutoStartManagementActivity"
            "huawei", "honor" -> "com.huawei.systemmanager/.startupmgr.ui.StartupNormalAppListActivity"
            "oppo", "realme", "oneplus" -> "com.coloros.safecenter/.permission.startup.StartupAppListActivity"
            "vivo", "iqoo" -> "com.iqoo.secure/.ui.phoneoptimize.AddWhiteListActivity"
            "samsung" -> "com.samsung.android.lool/com.samsung.android.sm.ui.battery.BatteryActivity"
            else -> null
        }?.let(ComponentName::unflattenFromString)
        val opened = (component != null && openSettings(Intent().setComponent(component))) || openSettings(appDetailsIntent())
        call.resolve(JSObject().put("opened", opened))
    }

    private fun notificationsEnabled(): Boolean = NotificationManagerCompat.from(context).areNotificationsEnabled()

    private fun canScheduleExactAlarms(): Boolean = Build.VERSION.SDK_INT < 31 ||
        (context.getSystemService(Context.ALARM_SERVICE) as AlarmManager).canScheduleExactAlarms()

    private fun packageUri(): Uri = Uri.fromParts("package", context.packageName, null)

    private fun appDetailsIntent(): Intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri())

    private fun exactAlarmIntent(): Intent = Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, packageUri())

    private fun openSettings(intent: Intent): Boolean = tryOpenSettings {
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    private fun tryOpenSettings(launch: () -> Unit): Boolean = try {
        launch()
        true
    } catch (_: ActivityNotFoundException) {
        false
    } catch (_: SecurityException) {
        false
    }

    @PluginMethod
    fun scheduleTaskNotification(call: PluginCall) {
        val context = context
        val id = call.getString("id") ?: run { call.reject("id is required"); return }
        val title = call.getString("title")
        val body = call.getString("body") ?: ""
        val at = call.getLong("at") ?: run { call.reject("at is required"); return }
        val displayAt = call.getLong("displayAt") ?: run { call.reject("displayAt is required"); return }
        val taskId = call.getString("taskId") ?: id
        val reminder = org.json.JSONObject().put("id", id).put("title", title).put("body", body)
            .put("taskId", taskId).put("version", call.getInt("version") ?: 0).put("at", at)
            .put("displayAt", displayAt)
            .put("isAllDay", call.getBoolean("isAllDay") ?: false)
            .put("persistent", call.getBoolean("persistent") ?: false)
        call.getString("displayTimezone")?.let { reminder.put("displayTimezone", it) }
        call.getString("note")?.let { reminder.put("note", it) }
        try {
            ReminderSchedule.schedule(context, reminder)
            call.resolve()
        } catch (error: Exception) {
            call.reject("Could not schedule the task reminder", error)
        }
    }

    @PluginMethod
    fun cancelTaskNotification(call: PluginCall) {
        val id = call.getString("id") ?: run { call.reject("id is required"); return }
        ReminderSchedule.cancel(context, id)
        (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(id.hashCode())
        call.resolve()
    }

    @PluginMethod
    fun syncWidgetData(call: PluginCall) {
        val tasks = call.getArray("tasks") ?: JSArray()
        context.getSharedPreferences(DailyOSStore.PREFS, Context.MODE_PRIVATE).edit()
            .putString("widget_tasks", tasks.toString())
            .putString("widget_focus", call.getString("focusStatus"))
            .apply()
        TodayTasksWidgetProvider.refresh(context)
        MiniCalendarWidgetProvider.refresh(context)
        call.resolve()
    }

    @PluginMethod
    fun enqueueNativeOutboxFlush(call: PluginCall) {
        val sessionId = call.getString("sessionId") ?: run { call.reject("sessionId is required"); return }
        val supplied = call.getArray("mutations") ?: JSArray()
        val pending = synchronized(DailyOSStore.lock) {
            val prefs = DailyOSStore.prefs(context)
            val sameSession = prefs.getString("session_id", null) == sessionId
            val editor = prefs.edit().putString("base_url", call.getString("baseUrl")).putString("session_id", sessionId)
            val refresh = call.getString("refreshToken")
            if (!sameSession || prefs.getString("previous_refresh_token", null) != refresh) {
                editor.putString("access_token", call.getString("accessToken")).putString("refresh_token", refresh)
                    .remove("previous_refresh_token")
            }
            val old = if (sameSession) DailyOSStore.outbox(context) else JSONArray()
            for (index in 0 until supplied.length()) {
                val item = supplied.optJSONObject(index) ?: continue
                if ((0 until old.length()).none { old.optJSONObject(it)?.optString("client_mutation_id") == item.optString("client_mutation_id") }) old.put(item)
            }
            if (!sameSession) DailyOSStore.saveOutbox(context, JSONArray())
            if (!editor.remove("outbox").commit()) {
                call.reject("Native outbox could not be saved")
                return
            }
            DailyOSStore.saveOutbox(context, old)
            (0 until old.length()).any { old.optJSONObject(it)?.optString("status", "pending") == "pending" }
        }
        if (pending) OutboxSyncWorker.enqueue(context)
        call.resolve()
    }

    @PluginMethod
    fun getNativeSession(call: PluginCall) {
        val prefs = DailyOSStore.prefs(context)
        val sessionId = call.getString("sessionId")
        val result = synchronized(DailyOSStore.lock) {
            if (sessionId == null || sessionId != prefs.getString("session_id", null)) JSObject()
            else JSObject().put("accessToken", prefs.getString("access_token", null))
                .put("refreshToken", prefs.getString("refresh_token", null))
                .put("previousRefreshToken", prefs.getString("previous_refresh_token", null))
        }
        call.resolve(result)
    }

    @PluginMethod
    fun clearNativeSession(call: PluginCall) {
        synchronized(DailyOSStore.lock) {
            DailyOSStore.saveOutbox(context, JSONArray())
            DailyOSStore.prefs(context).edit().remove("session_id").remove("base_url")
                .remove("access_token").remove("refresh_token").remove("previous_refresh_token")
                .remove("outbox").remove("widget_tasks").remove("widget_focus")
                .putBoolean("recording_enabled", false).commit()
            val manager = androidx.work.WorkManager.getInstance(context)
            manager.cancelUniqueWork("dailyos_outbox_sync")
            manager.cancelUniqueWork("dailyos-call-recording-sync")
        }
        TodayTasksWidgetProvider.refresh(context)
        MiniCalendarWidgetProvider.refresh(context)
        call.resolve()
    }
}
internal object DailyOSStore {
    const val PREFS = "dailyos_native"
    fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    val lock = Any()

    fun outbox(context: Context): JSONArray = synchronized(lock) {
        val prefs = prefs(context)
        val legacy = prefs.getString("outbox", null)
        NativeOutbox(context).use { store ->
            if (legacy != null) {
                val migrated = runCatching { JSONArray(legacy) }.getOrDefault(JSONArray())
                if (migrated.length() > 0 && store.read().length() == 0) store.replace(migrated)
                check(prefs.edit().remove("outbox").commit()) { "Could not migrate outbox mirror" }
            }
            store.read()
        }
    }

    fun saveOutbox(context: Context, items: JSONArray) {
        synchronized(lock) {
            NativeOutbox(context).use { it.replace(items) }
            // Keep the SharedPreferences mirror durable for older native clients during migration.
            check(prefs(context).edit().putString("outbox", items.toString()).commit()) { "Could not save outbox mirror" }
        }
    }
}
