package io.dailyos.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import org.json.JSONArray

class TodayTasksWidgetProvider : AppWidgetProvider() {
    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == Intent.ACTION_LOCALE_CHANGED) refresh(context)
    }

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        ids.forEach { id ->
            val views = RemoteViews(context.packageName, R.layout.widget_today_tasks)
            views.setTextViewText(R.id.widget_today_tasks_heading, context.getString(R.string.widget_today_tasks_heading))
            views.removeAllViews(R.id.widget_task_rows)
            val tasks = runCatching { JSONArray(DailyOSStore.prefs(context).getString("widget_tasks", "[]")) }.getOrDefault(JSONArray())
            for (index in 0 until minOf(tasks.length(), 5)) {
                val task = tasks.optJSONObject(index) ?: continue
                val row = RemoteViews(context.packageName, R.layout.widget_task_row)
                val taskId = task.optString("id")
                val checked = task.optBoolean("completed")
                val title = task.optString("title", context.getString(R.string.widget_task_default_title))
                row.setTextViewText(R.id.widget_task_title, (if (checked) "✓  " else "○  ") + title)
                row.setTextColor(R.id.widget_task_title, context.getColor(R.color.widget_text))
                val action = Intent(context, NotificationActionReceiver::class.java).putExtra("taskId", taskId).putExtra("action", "complete")
                row.setOnClickPendingIntent(R.id.widget_task_title, PendingIntent.getBroadcast(context, taskId.hashCode(), action, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
                views.addView(R.id.widget_task_rows, row)
            }
            manager.updateAppWidget(id, views)
        }
    }

    companion object {
        fun refresh(context: Context) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(ComponentName(context, TodayTasksWidgetProvider::class.java))
            TodayTasksWidgetProvider().onUpdate(context, manager, ids)
        }
    }
}
