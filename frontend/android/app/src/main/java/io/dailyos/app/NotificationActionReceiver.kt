package io.dailyos.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationManagerCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import java.util.UUID

class NotificationActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.getStringExtra("action") ?: return
        val id = intent.getStringExtra("id") ?: intent.data?.pathSegments?.firstOrNull()
        if (id != null && !ReminderSchedule.cancel(context, id, intent.getStringExtra("generation").orEmpty())) return
        if (action == DISMISS) return

        val taskId = intent.getStringExtra("taskId") ?: return
        val notificationId = intent.getIntExtra("notificationId", id?.hashCode() ?: taskId.hashCode())
        NotificationManagerCompat.from(context).cancel(notificationId)
        if (action == SNOOZE) {
            val snoozeAt = Calendar.getInstance().apply { add(Calendar.MINUTE, 15) }.timeInMillis
            val snoozed = JSONObject().put("id", "snooze:$taskId").put("taskId", taskId)
                .put("title", intent.getStringExtra("title")).put("body", intent.getStringExtra("body"))
                .put("note", intent.getStringExtra("note")).put("persistent", intent.getBooleanExtra("persistent", false))
                .put("version", intent.getIntExtra("version", 0)).put("at", snoozeAt)
                .put("isAllDay", intent.getBooleanExtra("isAllDay", false))
            if (intent.hasExtra("displayAt")) snoozed.put("displayAt", intent.getLongExtra("displayAt", 0L))
            intent.getStringExtra("displayTimezone")?.let { snoozed.put("displayTimezone", it) }
            ReminderSchedule.schedule(context, snoozed)
        } else if (action == COMPLETE) {
            synchronized(DailyOSStore.lock) {
                val prefs = DailyOSStore.prefs(context)
                if (prefs.getString("session_id", null) == null) return
                val tasks = runCatching { JSONArray(prefs.getString("widget_tasks", "[]")) }.getOrDefault(JSONArray())
                val task = (0 until tasks.length()).mapNotNull(tasks::optJSONObject).find { it.optString("id") == taskId }
                if (task?.optBoolean("completed") == true) return
                task?.put("completed", true)
                val version = task?.optInt("version") ?: intent.getIntExtra("version", 0)
                val now = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", java.util.Locale.US).format(java.util.Date())
                val mutation = JSONObject().put("client_mutation_id", UUID.randomUUID().toString())
                    .put("entity_type", "task").put("entity_id", taskId).put("op", "upsert")
                    .put("base_version", if (version > 0) version else JSONObject.NULL)
                    .put("payload", JSONObject().put("status", "completed").put("completed_at", now))
                    .put("created_at", now)
                val queue = DailyOSStore.outbox(context).put(mutation)
                DailyOSStore.saveOutbox(context, queue)
                prefs.edit().putString("widget_tasks", tasks.toString()).commit()
            }
            OutboxSyncWorker.enqueue(context)
            TodayTasksWidgetProvider.refresh(context)
        }
    }

    companion object {
        internal const val COMPLETE = "complete"
        internal const val SNOOZE = "snooze"
        internal const val DISMISS = "dismiss"
    }
}
