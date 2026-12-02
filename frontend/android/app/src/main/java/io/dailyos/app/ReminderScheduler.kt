package io.dailyos.app

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal object ReminderSchedule {
    private const val KEY = "scheduled_reminders"
    private const val RETRY_DELAY_MILLIS = 60_000L
    private const val MAX_RETRIES = 5

    fun schedule(context: Context, reminder: JSONObject) {
        val id = reminder.optString("id")
        if (id.isBlank()) return
        synchronized(DailyOSStore.lock) {
            if (reminder.optLong("at") <= System.currentTimeMillis()) {
                cancel(context, id)
                return
            }
            val scheduled = JSONObject(reminder.toString()).put("generation", UUID.randomUUID().toString())
            val others = read(context).filterNot { it.optString("id") == id }
            save(context, others + scheduled)
            try {
                arm(context, scheduled)
            } catch (error: RuntimeException) {
                runCatching { cancel(context, id) }.onFailure(error::addSuppressed)
                throw error
            }
        }
    }

    fun cancel(context: Context, id: String, generation: String? = null): Boolean =
        synchronized(DailyOSStore.lock) {
            val reminders = read(context)
            val current = reminders.find { it.optString("id") == id }
            if (generation != null && current != null && current.optString("generation") != generation) {
                return@synchronized false
            }
            if (current != null) save(context, reminders - current)
            disarm(context, id)
            true
        }

    fun deliver(context: Context, intent: Intent, show: (JSONObject) -> Unit) {
        val id = intent.getStringExtra("id") ?: return
        synchronized(DailyOSStore.lock) {
            val reminders = read(context)
            val reminder = reminders.find { it.optString("id") == id } ?: return
            val others = reminders - reminder
            if (isLegacyTaskAlarm(reminder)) {
                save(context, others)
                disarm(context, id)
                return
            }
            val now = System.currentTimeMillis()
            if (!matchesDelivery(reminder, intent.getStringExtra("generation"), intent.getLongExtra("alarmAt", 0L), now)) return

            val retries = reminder.optInt("retries")
            if (reminder.optBoolean("persistent") && retries < MAX_RETRIES) {
                val next = JSONObject(reminder.toString())
                    .put("retries", retries + 1)
                    .put("nextAlertAt", now + RETRY_DELAY_MILLIS)
                save(context, others + next)
                arm(context, next)
            } else {
                save(context, others)
            }
            show(reminder)
        }
    }

    fun restore(context: Context) {
        synchronized(DailyOSStore.lock) {
            val now = System.currentTimeMillis()
            val reminders = read(context)
            val (pending, obsolete) = reminders.partition { reminder ->
                !isLegacyTaskAlarm(reminder) &&
                    (reminder.optString("generation").isNotEmpty() || alarmAt(reminder) > now)
            }
            if (obsolete.isNotEmpty()) {
                save(context, pending)
                obsolete.forEach { disarm(context, it.optString("id")) }
            }
            pending.forEach { arm(context, it) }
        }
    }

    // Old schedules stored a trigger without the task dates needed to correct it.
    // The workspace rebuilds them from local task data. User-requested snoozes use their own trigger.
    internal fun isLegacyTaskAlarm(reminder: JSONObject): Boolean =
        !reminder.has("displayAt") && !reminder.optString("id").startsWith("snooze:")

    internal fun matchesDelivery(reminder: JSONObject, generation: String?, intentAt: Long, now: Long): Boolean {
        val at = alarmAt(reminder)
        val currentGeneration = reminder.optString("generation")
        return at <= now && (currentGeneration.isEmpty() || (generation == currentGeneration && intentAt == at))
    }

    private fun read(context: Context): List<JSONObject> {
        val saved = DailyOSStore.prefs(context).getString(KEY, "[]")
        val reminders = runCatching { JSONArray(saved) }.getOrDefault(JSONArray())
        return (0 until reminders.length()).mapNotNull(reminders::optJSONObject)
    }

    private fun save(context: Context, reminders: List<JSONObject>) {
        val saved = JSONArray(reminders).toString()
        check(DailyOSStore.prefs(context).edit().putString(KEY, saved).commit()) { "Could not persist reminders" }
    }

    private fun alarmAt(reminder: JSONObject): Long = reminder.optLong("nextAlertAt", reminder.optLong("at"))

    private fun disarm(context: Context, id: String) {
        val pending = PendingIntent.getBroadcast(
            context, 0, reminderIntent(context, id),
            PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE,
        ) ?: return
        val alarm = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        alarm.cancel(pending)
        pending.cancel()
    }

    private fun arm(context: Context, reminder: JSONObject) {
        val at = alarmAt(reminder)
        val id = reminder.getString("id")
        val intent = reminderIntent(context, id)
            .putExtra("id", id)
            .putExtra("generation", reminder.optString("generation"))
            .putExtra("alarmAt", at)
        val pending = PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val alarm = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarm.canScheduleExactAlarms()) {
            try {
                alarm.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending)
                return
            } catch (error: SecurityException) {
                Log.w("DailyOSReminder", "Exact alarm permission changed before scheduling", error)
            }
        }
        alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending)
    }

    private fun reminderIntent(context: Context, id: String): Intent = Intent(context, ReminderReceiver::class.java)
        .setData(Uri.parse("dailyos://reminder/${Uri.encode(id)}"))
}
