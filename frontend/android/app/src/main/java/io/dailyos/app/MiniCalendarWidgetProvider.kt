package io.dailyos.app

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.text.format.DateFormat
import android.widget.RemoteViews
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class MiniCalendarWidgetProvider : AppWidgetProvider() {
    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == Intent.ACTION_LOCALE_CHANGED) refresh(context)
    }

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        if (ids.isEmpty()) return

        val date = Date()
        val locale = Locale.getDefault()
        val monthPattern = DateFormat.getBestDateTimePattern(locale, "yMMMM")
        val month = SimpleDateFormat(monthPattern, locale).format(date)
        val day = SimpleDateFormat("d", locale).format(date)
        val focusStatus = focusStatusText(context)
        ids.forEach { id ->
            val views = RemoteViews(context.packageName, R.layout.widget_mini_calendar)
            views.setTextViewText(R.id.widget_month, month)
            views.setTextViewText(R.id.widget_day, day)
            views.setTextViewText(R.id.widget_focus, focusStatus)
            manager.updateAppWidget(id, views)
        }
    }

    private fun focusStatusText(context: Context): String {
        val status = DailyOSStore.prefs(context).getString("widget_focus", null)
            ?: return context.getString(R.string.widget_focus_status)
        // The widget bridge supplies its built-in focus states in Simplified Chinese.
        val chinese = context.createConfigurationContext(Configuration(context.resources.configuration).apply {
            setLocale(Locale.SIMPLIFIED_CHINESE)
        })
        val label = when (status) {
            chinese.getString(R.string.widget_focus_running) -> R.string.widget_focus_running
            chinese.getString(R.string.widget_focus_paused) -> R.string.widget_focus_paused
            chinese.getString(R.string.widget_focus_idle) -> R.string.widget_focus_idle
            chinese.getString(R.string.widget_focus_status) -> R.string.widget_focus_status
            else -> return status
        }
        return context.getString(label)
    }

    companion object {
        fun refresh(context: Context) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(ComponentName(context, MiniCalendarWidgetProvider::class.java))
            MiniCalendarWidgetProvider().onUpdate(context, manager, ids)
        }
    }
}
