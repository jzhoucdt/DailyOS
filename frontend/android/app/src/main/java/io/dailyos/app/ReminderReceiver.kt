package io.dailyos.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.text.format.DateFormat
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone

class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        ReminderSchedule.deliver(context, intent) { reminder -> showNotification(context, reminder) }
    }

    private fun showNotification(context: Context, reminder: JSONObject) {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID, context.getString(R.string.reminder_channel_name), NotificationManager.IMPORTANCE_HIGH,
            ).apply {
                setSound(
                    RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
                    AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build(),
                )
                enableVibration(true)
            }
            manager.createNotificationChannel(channel)
        }
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return

        val id = reminder.getString("id")
        val time = formatReminderTime(context, reminder)
        val note = reminder.optString("note").ifBlank { reminder.optString("body") }
            .trim().replace(Regex("\\s+"), " ")
        val snippet = if (note.length > 100) note.take(100).trimEnd() + "…" else note
        val open = PendingIntent.getActivity(
            context, 0,
            Intent(context, MainActivity::class.java)
                .setData(Uri.parse("dailyos://reminder/${Uri.encode(id)}/open")),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_dailyos_notification)
            .setContentTitle(reminder.optString("title", context.getString(R.string.reminder_default_title)))
            .setContentText(if (snippet.isEmpty()) time else context.getString(R.string.reminder_with_note, time, snippet))
            .setShowWhen(false)
            .setContentIntent(open)
            .setAutoCancel(!reminder.optBoolean("persistent"))
            .setDeleteIntent(action(context, reminder, NotificationActionReceiver.DISMISS))
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setDefaults(NotificationCompat.DEFAULT_SOUND or NotificationCompat.DEFAULT_VIBRATE)
            .addAction(
                0, context.getString(R.string.reminder_action_complete),
                action(context, reminder, NotificationActionReceiver.COMPLETE),
            )
            .addAction(
                0, context.getString(R.string.reminder_action_snooze),
                action(context, reminder, NotificationActionReceiver.SNOOZE),
            )
        if (snippet.isNotEmpty()) {
            notification.setStyle(NotificationCompat.BigTextStyle().bigText(
                context.getString(R.string.reminder_with_expanded_note, time, snippet),
            ))
        }
        try {
            manager.notify(id.hashCode(), notification.build())
        } catch (error: SecurityException) {
            Log.w("DailyOSReminder", "Notification permission changed before delivery", error)
        }
    }

    private fun action(context: Context, reminder: JSONObject, action: String): PendingIntent {
        val id = reminder.getString("id")
        val generation = reminder.optString("generation")
        val intent = Intent(context, NotificationActionReceiver::class.java)
            .setData(Uri.parse("dailyos://reminder/${Uri.encode(id)}/$action/$generation"))
            .putExtra("action", action)
            .putExtra("id", id)
            .putExtra("generation", generation)
            .putExtra("taskId", reminder.optString("taskId", id))
            .putExtra("version", reminder.optInt("version"))
            .putExtra("title", reminder.optString("title").takeUnless { reminder.isNull("title") })
            .putExtra("body", reminder.optString("body"))
            .putExtra("note", reminder.optString("note"))
            .putExtra("persistent", reminder.optBoolean("persistent"))
            .putExtra("isAllDay", reminder.optBoolean("isAllDay"))
            .putExtra("displayTimezone", reminder.optString("displayTimezone"))
        if (reminder.has("displayAt")) intent.putExtra("displayAt", reminder.getLong("displayAt"))
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private companion object {
        // Android keeps the importance of existing channels fixed after creation.
        const val CHANNEL_ID = "dailyos_high_priority_reminders"
    }
}

internal data class ReminderTimeStrings(
    val today: String,
    val tomorrow: String,
    val allDayFormat: (prefix: String) -> String,
    val timedFormat: (prefix: String, time: String) -> String,
    val datePattern: String,
)

internal fun formatReminderTime(
    context: Context,
    reminder: JSONObject,
    now: Long = System.currentTimeMillis(),
    deviceTimezone: TimeZone = TimeZone.getDefault(),
): String {
    val locale = Locale.getDefault()
    val strings = ReminderTimeStrings(
        today = context.getString(R.string.reminder_today),
        tomorrow = context.getString(R.string.reminder_tomorrow),
        allDayFormat = { prefix -> context.getString(R.string.reminder_all_day, prefix) },
        timedFormat = { prefix, time -> context.getString(R.string.reminder_timed, prefix, time) },
        datePattern = DateFormat.getBestDateTimePattern(locale, "MMMMd"),
    )
    return formatReminderTime(reminder, now, deviceTimezone, strings, locale)
}

internal fun formatReminderTime(
    reminder: JSONObject,
    now: Long = System.currentTimeMillis(),
    deviceTimezone: TimeZone = TimeZone.getDefault(),
    strings: ReminderTimeStrings = defaultReminderTimeStrings(Locale.getDefault()),
    locale: Locale = Locale.getDefault(),
): String {
    val displayAt = reminder.optLong("displayAt", reminder.getLong("at"))
    val isAllDay = reminder.optBoolean("isAllDay")
    val timezoneId = reminder.optString("displayTimezone")
    val zone = if (isAllDay && timezoneId.isNotBlank()) {
        TimeZone.getTimeZone(timezoneId).takeIf { it.id != "GMT" || timezoneId == "GMT" } ?: deviceTimezone
    } else deviceTimezone
    val today = Calendar.getInstance(zone).apply { timeInMillis = now }
    val reminderDay = Calendar.getInstance(zone).apply { timeInMillis = displayAt }
    val date = Date(displayAt)
    val prefix = when {
        sameDay(today, reminderDay) -> strings.today
        sameDay(today.apply { add(Calendar.DAY_OF_YEAR, 1) }, reminderDay) -> strings.tomorrow
        else -> SimpleDateFormat(strings.datePattern, locale).apply { timeZone = zone }.format(date)
    }
    if (isAllDay) return strings.allDayFormat(prefix)
    val time = SimpleDateFormat("HH:mm", locale).apply { timeZone = zone }.format(date)
    return strings.timedFormat(prefix, time)
}

internal fun defaultReminderTimeStrings(locale: Locale = Locale.getDefault()): ReminderTimeStrings =
    if (locale.language.equals("zh", ignoreCase = true)) {
        ReminderTimeStrings(
            today = "今天",
            tomorrow = "明天",
            allDayFormat = { prefix -> "$prefix, 全天" },
            timedFormat = { prefix, time -> "$prefix, $time" },
            datePattern = "M月d日",
        )
    } else {
        ReminderTimeStrings(
            today = "Today",
            tomorrow = "Tomorrow",
            allDayFormat = { prefix -> "$prefix, All day" },
            timedFormat = { prefix, time -> "$prefix, $time" },
            datePattern = "MMM d",
        )
    }

private fun sameDay(first: Calendar, second: Calendar): Boolean =
    first.get(Calendar.YEAR) == second.get(Calendar.YEAR) &&
        first.get(Calendar.DAY_OF_YEAR) == second.get(Calendar.DAY_OF_YEAR)
