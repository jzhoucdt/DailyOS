package io.dailyos.app

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.widget.RemoteViews
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class MiniCalendarWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val date = Date()
        ids.forEach { id ->
            val views = RemoteViews(context.packageName, R.layout.widget_mini_calendar)
            views.setTextViewText(R.id.widget_month, SimpleDateFormat("MMMM yyyy", Locale.getDefault()).format(date))
            views.setTextViewText(R.id.widget_day, SimpleDateFormat("d", Locale.getDefault()).format(date))
            views.setTextViewText(R.id.widget_focus, DailyOSStore.prefs(context).getString("widget_focus", "专注状态"))
            manager.updateAppWidget(id, views)
        }
    }
    companion object {
        fun refresh(context: Context) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(ComponentName(context, MiniCalendarWidgetProvider::class.java))
            MiniCalendarWidgetProvider().onUpdate(context, manager, ids)
        }
    }
}
