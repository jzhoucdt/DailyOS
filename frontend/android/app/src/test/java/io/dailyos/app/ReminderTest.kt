package io.dailyos.app

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.util.Locale
import java.util.TimeZone

class ReminderTest {
    private val utc = TimeZone.getTimeZone("UTC")
    private val zhStrings = defaultReminderTimeStrings(Locale.SIMPLIFIED_CHINESE)
    private val enStrings = defaultReminderTimeStrings(Locale.US)

    @Test
    fun timedNotificationsDisplayTheTaskStartForBothAlertTimes() {
        val start = millis("2026-12-02T21:15:00Z")
        for (trigger in listOf(millis("2026-12-02T21:10:00Z"), start)) {
            val reminder = JSONObject().put("at", trigger).put("displayAt", start)
            assertEquals("今天, 21:15", formatReminderTime(reminder, trigger, utc, zhStrings, Locale.SIMPLIFIED_CHINESE))
            assertEquals("Today, 21:15", formatReminderTime(reminder, trigger, utc, enStrings, Locale.US))
        }
    }

    @Test
    fun allDayNotificationDisplaysTheStartDateInTheTaskTimezone() {
        val now = millis("2026-12-03T00:10:00Z")
        val start = millis("2026-12-03T05:00:00Z")
        val reminder = JSONObject().put("at", now).put("displayAt", start)
            .put("isAllDay", true).put("displayTimezone", "America/New_York")
        assertEquals("明天, 全天", formatReminderTime(reminder, now, utc, zhStrings, Locale.SIMPLIFIED_CHINESE))
        assertEquals("12月3日, 全天", formatReminderTime(reminder, millis("2026-12-01T12:00:00Z"), utc, zhStrings, Locale.SIMPLIFIED_CHINESE))
        assertEquals("Tomorrow, All day", formatReminderTime(reminder, now, utc, enStrings, Locale.US))
        assertEquals("Dec 3, All day", formatReminderTime(reminder, millis("2026-12-01T12:00:00Z"), utc, enStrings, Locale.US))
    }

    @Test
    fun snoozeKeepsTheTaskDisplayTimeAndLegacySnoozeCanStillDisplay() {
        val now = millis("2026-12-02T21:30:00Z")
        val start = millis("2026-12-02T21:15:00Z")
        val snoozed = JSONObject().put("id", "snooze:task").put("at", now)
        assertEquals("今天, 21:30", formatReminderTime(snoozed, now, utc, zhStrings, Locale.SIMPLIFIED_CHINESE))
        snoozed.put("displayAt", start)
        assertEquals("今天, 21:15", formatReminderTime(snoozed, now, utc, zhStrings, Locale.SIMPLIFIED_CHINESE))
        assertEquals("Today, 21:15", formatReminderTime(snoozed, now, utc, enStrings, Locale.US))
    }

    @Test
    fun obsoleteTaskScheduleIsIdentifiedWithoutDroppingSnoozesOrCorrectedSchedules() {
        val legacy = JSONObject().put("id", "task:5").put("at", 10_000L).put("generation", "legacy")
        val snoozed = JSONObject().put("id", "snooze:task").put("at", 10_000L)
        val corrected = JSONObject(legacy.toString()).put("at", 7_000L).put("displayAt", 8_000L)
        assertTrue(ReminderSchedule.isLegacyTaskAlarm(legacy))
        assertFalse(ReminderSchedule.isLegacyTaskAlarm(snoozed))
        assertFalse(ReminderSchedule.isLegacyTaskAlarm(corrected))
    }

    @Test
    fun onlyCurrentGenerationAndTriggerCanDeliverAfterReplacementOrRetry() {
        val reminder = JSONObject().put("id", "task:5").put("at", 7_000L)
            .put("displayAt", 8_000L).put("generation", "corrected")
        assertFalse(ReminderSchedule.matchesDelivery(reminder, "old", 10_000L, 10_000L))
        assertFalse(ReminderSchedule.matchesDelivery(reminder, "corrected", 10_000L, 10_000L))
        assertFalse(ReminderSchedule.matchesDelivery(reminder, "corrected", 7_000L, 6_999L))
        assertTrue(ReminderSchedule.matchesDelivery(reminder, "corrected", 7_000L, 7_000L))

        reminder.put("nextAlertAt", 67_000L)
        assertFalse(ReminderSchedule.matchesDelivery(reminder, "corrected", 7_000L, 67_000L))
        assertTrue(ReminderSchedule.matchesDelivery(reminder, "corrected", 67_000L, 67_000L))
    }

    private fun millis(iso: String): Long = Instant.parse(iso).toEpochMilli()
}
